#!/usr/bin/env python3
"""Synthetic OTLP -> Alloy -> Loki/Tempo storage contract; not a real end-to-end request.

Only generated fixtures are sent. No SDK/provider/credential dependencies.
"""
import argparse
import base64
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid


def local_url(value):
    u = urllib.parse.urlsplit(value)
    if u.scheme != "http" or u.hostname not in {"localhost", "127.0.0.1"} or u.username or u.password or u.query or u.fragment:
        raise argparse.ArgumentTypeError("use a loopback-only HTTP endpoint without credentials")
    return value.rstrip("/")


def request(url, data=None):
    req = urllib.request.Request(url, None if data is None else json.dumps(data).encode(),
                                 headers={"Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as response:
        raw = response.read()
        return json.loads(raw) if raw else {}


def any_value(value):
    if isinstance(value, str):
        return {"stringValue": value}
    if isinstance(value, bool):
        return {"boolValue": value}
    if isinstance(value, int):
        return {"intValue": str(value)}
    if isinstance(value, dict):
        return {"kvlistValue": {"values": attributes(value)}}
    raise ValueError("unsupported fixture value")


def attributes(values):
    return [{"key": key, "value": any_value(value)} for key, value in values.items()]


def hex_id(value, size):
    if re.fullmatch("[a-fA-F0-9]{" + str(size * 2) + "}", value):
        return value.lower()
    return base64.b64decode(value).hex()


def spans_in(value):
    if isinstance(value, dict):
        for key, child in value.items():
            if key == "spans" and isinstance(child, list):
                yield from child
            else:
                yield from spans_in(child)
    elif isinstance(value, list):
        for child in value:
            yield from spans_in(child)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--collector", type=local_url, required=True)
    parser.add_argument("--grafana", type=local_url, default="http://localhost/grafana")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new evidence path")
    run_id = uuid.uuid4().hex
    now = time.time_ns()
    trace_id = uuid.uuid4().hex
    ids = [uuid.uuid4().hex[:16] for _ in range(3)]
    sentinel = "SYNTH_PRIVATE_FIELD_" + run_id
    blocked = "UNPROTECTED_FIXTURE_" + run_id
    resource = attributes({"service.name": "p3-canary", "project": "agent-mcp-e2e-demo", "secret.extra": sentinel})
    scope = {"name": sentinel, "version": sentinel, "attributes": attributes({"secret.extra": sentinel})}
    spans = []
    for i, operation in enumerate(["canary.root", "mcp.call", "api.request"]):
        spans.append({"traceId": trace_id, "spanId": ids[i],
                      **({"parentSpanId": ids[i - 1]} if i else {}), "name": sentinel, "kind": 2,
                      "startTimeUnixNano": str(now + i * 1000), "endTimeUnixNano": str(now + 1000000),
                      "status": {"code": 1, "message": sentinel},
                      "attributes": attributes({"demo.operation": operation, "run_id": run_id, "secret.extra": sentinel})})
    request(args.collector + "/v1/traces", {"resourceSpans": [{"resource": {"attributes": resource},
        "scopeSpans": [{"scope": scope, "spans": spans}]}]})
    # Native instrumentation has no custom demo.operation/run_id on every span.
    native_trace_id = uuid.uuid4().hex
    native_ids = [uuid.uuid4().hex[:16] for _ in range(2)]
    native_spans = [{"traceId": native_trace_id, "spanId": native_ids[i],
        **({"parentSpanId": native_ids[0]} if i else {}), "name": sentinel, "kind": 3 if i else 2,
        "startTimeUnixNano": str(now), "endTimeUnixNano": str(now + 1000000),
        "attributes": attributes({"http.url": sentinel}),
        "events": [{"timeUnixNano": str(now), "name": sentinel, "attributes": attributes({"exception.message": sentinel})}]}
        for i in range(2)]
    request(args.collector + "/v1/traces", {"resourceSpans": [{"resource": {"attributes": attributes({
        "service.name": "context-mesh", "project": "agent-mcp-e2e-demo"})},
        "scopeSpans": [{"scope": {"name": "fastmcp"}, "spans": native_spans}]}]})
    bodies = [
        {"protocol": "mcp", "direction": "request", "payload": "synthetic.user@example.invalid 090-1234-5678 Bearer SYNTH_TOKEN", "run_id": run_id, "protection": "sanitized", "secret.extra": sentinel},
        {"protocol": "mcp", "direction": "response", "payload": '{"cities":100,"temperatures":12000}', "run_id": run_id, "protection": "sanitized"},
        {"protocol": "http", "direction": "response", "payload": "x" * 3000, "run_id": run_id, "protection": "sanitized"},
        {"protocol": "llm", "direction": "request", "payload": blocked, "run_id": run_id, "protection": "raw"},
        blocked,
    ]
    send_results = []
    for body in bodies:
        record = {"timeUnixNano": str(now), "observedTimeUnixNano": str(now), "severityNumber": 9,
                  "severityText": sentinel, "traceId": trace_id, "spanId": ids[0],
                  "body": any_value(body), "attributes": attributes({"secret.extra": sentinel})}
        try:
            response = request(args.collector + "/v1/logs", {"resourceLogs": [{"resource": {"attributes": resource},
                "scopeLogs": [{"scope": scope, "logRecords": [record]}]}]})
            send_results.append({"accepted": True, "partial_success": response.get("partialSuccess", {})})
        except urllib.error.HTTPError as exc:
            # A malformed fixture can be rejected or dropped, but must never be stored.
            send_results.append({"accepted": False, "status": exc.code})
    wrong_project = {"resourceLogs": [{"resource": {"attributes": attributes({"service.name": "p3-canary", "project": "other"})},
        "scopeLogs": [{"logRecords": [{"timeUnixNano": str(now), "body": any_value({**bodies[1], "payload": blocked})}]}]}]}
    request(args.collector + "/v1/logs", wrong_project)
    loki = args.grafana + "/api/datasources/proxy/uid/agent-mcp-e2e-loki"
    tempo = args.grafana + "/api/datasources/proxy/uid/agent-mcp-e2e-tempo"
    query = urllib.parse.urlencode({"query": '{pipeline="agent-mcp-e2e"} |= "' + run_id + '"',
                                   "start": str(now - 1000000000), "end": str(now + 60000000000), "limit": 100})
    logs = []
    trace = {}
    native_trace = {}
    for _ in range(30):
        log_result = request(loki + "/loki/api/v1/query_range?" + query)
        logs = [item[1] for stream in log_result.get("data", {}).get("result", []) for item in stream.get("values", [])]
        try:
            trace = request(tempo + "/api/traces/" + trace_id)
            native_trace = request(tempo + "/api/traces/" + native_trace_id)
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                raise
        if len(logs) >= 3 and len(list(spans_in(trace))) >= 3 and len(list(spans_in(native_trace))) >= 2:
            break
        time.sleep(1)
    stored_spans = list(spans_in(trace))
    span_map = {hex_id(item["spanId"], 8): item for item in stored_spans}
    native_stored = list(spans_in(native_trace))
    native_map = {hex_id(item["spanId"], 8): item for item in native_stored}
    raw = json.dumps(trace) + json.dumps(native_trace) + "\n" + "\n".join(logs)
    log_objects = [json.loads(line) for line in logs]
    payloads = [item.get("body", {}) for item in log_objects]
    # The Loki exporter writes an OTLP map body as JSON under body.
    payloads = [json.loads(item) if isinstance(item, str) else item for item in payloads]
    checks = {
        "exactly_three_logs": len(logs) == 3,
        "exactly_three_spans": len(stored_spans) == 3,
        "span_parent_chain": len(span_map) == 3 and all(hex_id(span_map[ids[i]].get("parentSpanId", ""), 8) == ids[i - 1] for i in [1, 2]),
        "trace_id_preserved": len(stored_spans) == 3 and all(hex_id(s["traceId"], 16) == trace_id for s in stored_spans),
        "unknown_fields_removed": sentinel not in raw,
        "unsafe_and_nonproject_dropped": blocked not in raw,
        "email_phone_token_redacted": "synthetic.user@example.invalid" not in raw and "090-1234-5678" not in raw and "SYNTH_TOKEN" not in raw and all(marker in raw for marker in ["[EMAIL]", "[PHONE]", "[CREDENTIAL]"]),
        "truncation_marked_and_bounded": any(p.get("truncated") is True and len(p.get("payload", "")) == 2048 for p in payloads),
        "all_bodies_bounded": all(len(p.get("payload", "")) <= 2048 for p in payloads),
        "logs_reference_trace": len(logs) == 3 and all(item.get("traceid") == trace_id for item in log_objects),
        "native_shaped_spans_kept": len(native_stored) == 2 and set(s["name"] for s in native_stored) == {"mcp.call", "api.request"},
        "native_parent_preserved": native_ids[1] in native_map and hex_id(native_map[native_ids[1]].get("parentSpanId", ""), 8) == native_ids[0],
        "native_events_removed": len(native_stored) == 2 and all(not s.get("events") for s in native_stored),
    }
    result = {"schema": "agent-mcp-e2e-p3-probe/v1", "observed_at": datetime.now(timezone.utc).isoformat(),
        "run_id": run_id, "trace_id": trace_id, "native_shaped_trace_id": native_trace_id, "checks": checks, "passed": all(checks.values()),
        "log_count": len(logs), "spans": [{"name": s["name"], "span_id": hex_id(s["spanId"], 8),
            "parent_span_id": hex_id(s["parentSpanId"], 8) if s.get("parentSpanId") else None} for s in stored_spans],
        "log_ingest": send_results, "limits": ["synthetic telemetry, not a live UI/A2A/MCP/LLM transaction", "regex scrubbing is a final safety net for declared fixtures; emitters must sanitize first", "Tempo storage is ephemeral; configured retention is not yet timed experimentally"]}
    with args.output.open("x") as handle:
        json.dump(result, handle, indent=2)
        handle.write("\n")
    print(json.dumps({"output": str(args.output), "passed": result["passed"], "checks": checks, "trace_id": trace_id}))
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
