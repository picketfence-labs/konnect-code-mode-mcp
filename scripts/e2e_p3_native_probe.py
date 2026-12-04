#!/usr/bin/env python3
"""Verify actual generated MCP -> injected requests -> isolated Product health in Tempo.

Only a discovered Product health GET is executed. No Agent, provider or production mutation.
"""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import time
import urllib.error
import urllib.request
import uuid

from e2e_p3_probe import attributes, any_value, hex_id, local_url, request


def names_from(value):
    names = set()
    if isinstance(value, dict):
        if isinstance(value.get("name"), str):
            names.add(value["name"])
        for child in value.values():
            names.update(names_from(child))
    elif isinstance(value, list):
        for child in value:
            names.update(names_from(child))
    elif isinstance(value, str):
        try:
            names.update(names_from(json.loads(value)))
        except (ValueError, TypeError):
            names.update(re.findall(r"[A-Za-z0-9_.-]*health[A-Za-z0-9_.-]*", value))
    return names


def service_spans(value, service=None):
    if isinstance(value, dict):
        for attr in value.get("resource", {}).get("attributes", []):
            if attr["key"] == "service.name":
                service = attr.get("value", {}).get("stringValue")
        for key, child in value.items():
            if key == "spans" and isinstance(child, list):
                yield from ({**s, "_service": service} for s in child)
            else:
                yield from service_spans(child, service)
    elif isinstance(value, list):
        for child in value:
            yield from service_spans(child, service)


def kind(span):
    value = span.get("kind")
    return {"SPAN_KIND_INTERNAL": 1, "SPAN_KIND_SERVER": 2, "SPAN_KIND_CLIENT": 3}.get(value, value)


def trace_ready(selected, root_id):
    known = {hex_id(s["spanId"], 8) for s in selected}
    clients = {hex_id(s["spanId"], 8) for s in selected if s["_service"] == "context-mesh" and kind(s) == 3}
    api_connected = any(s["_service"] == "insurance-api" and kind(s) == 2
                        and hex_id(s.get("parentSpanId", ""), 8) in clients for s in selected)
    connected = bool(selected) and all(not s.get("parentSpanId") or hex_id(s["parentSpanId"], 8) in known for s in selected)
    return root_id in known and api_connected and connected


def run(args, index):
    trace_id, root_id, run_id = uuid.uuid4().hex, uuid.uuid4().hex[:16], uuid.uuid4().hex
    start = time.time_ns()
    traceparent = "00-" + trace_id + "-" + root_id + "-01"
    headers = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "traceparent": traceparent}
    next_id = 0

    def rpc(method, params, notification=False):
        nonlocal next_id
        next_id += 1
        data = {"jsonrpc": "2.0", "method": method, "params": params}
        if not notification:
            data["id"] = next_id
        req = urllib.request.Request(args.mcp + "/mcp", json.dumps(data).encode(), headers)
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=25) as response:
            session = response.headers.get("Mcp-Session-Id")
            if session:
                headers["Mcp-Session-Id"] = session
            text = response.read().decode()
            if not text.strip():
                return {}
            if "text/event-stream" in response.headers.get("Content-Type", ""):
                values = [json.loads(line[5:]) for line in text.splitlines() if line.startswith("data:")]
                payload = next(v for v in values if v.get("id") == data.get("id"))
            else:
                payload = json.loads(text)
            if payload.get("error"):
                raise RuntimeError("MCP RPC error")
            return payload.get("result", {})

    init = rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                             "clientInfo": {"name": "e2e-p3-native-probe", "version": "1"}})
    headers["MCP-Protocol-Version"] = init["protocolVersion"]
    rpc("notifications/initialized", {}, True)
    discovery = rpc("tools/call", {"name": "list_tools", "arguments": {}, "_meta": {"traceparent": traceparent}})
    tools = [n for n in names_from(discovery) if "product" in n.lower() and re.search(r"health.*get$", n, re.I) and re.fullmatch(r"[A-Za-z0-9_.-]+", n)]
    if len(tools) != 1:
        raise RuntimeError("read-only Product health discovery unresolved")
    code = "return await call_tool(" + json.dumps(tools[0]) + ", {})"
    call = rpc("tools/call", {"name": "execute", "arguments": {"code": code}, "_meta": {"traceparent": traceparent}})
    if call.get("isError"):
        raise RuntimeError("MCP health tool failed")
    end = time.time_ns()
    root = {"traceId": trace_id, "spanId": root_id, "name": "canary.root", "kind": 3,
            "startTimeUnixNano": str(start), "endTimeUnixNano": str(end),
            "attributes": attributes({"demo.operation": "canary.root", "run_id": run_id})}
    resource = {"attributes": attributes({"service.name": "p3-canary", "project": "agent-mcp-e2e-demo"})}
    request(args.collector + "/v1/traces", {"resourceSpans": [{"resource": resource, "scopeSpans": [{"scope": {"name": "p3-native-probe"}, "spans": [root]}]}]})
    records = []
    for direction, payload in [("request", {"method": "tools/call", "name": "execute", "arguments": {"code": code}}), ("response", call)]:
        records.append({"timeUnixNano": str(end), "traceId": trace_id, "spanId": root_id,
            "body": any_value({"protocol": "mcp", "direction": direction, "run_id": run_id,
                               "protection": "sanitized", "payload": json.dumps(payload)})})
    request(args.collector + "/v1/logs", {"resourceLogs": [{"resource": resource, "scopeLogs": [{"logRecords": records}]}]})
    selected = []
    for attempt in range(30):
        try:
            trace = request(args.grafana + "/api/datasources/proxy/uid/agent-mcp-e2e-tempo/api/traces/" + trace_id)
            selected = list(service_spans(trace))
        except urllib.error.HTTPError as exc:
            if exc.code != 404:
                raise
        if trace_ready(selected, root_id):
            break
        time.sleep(1)
    ids = {hex_id(s["spanId"], 8) for s in selected}
    mcp = [s for s in selected if s["_service"] == "context-mesh" and s["name"] == "mcp.call"]
    clients = [s for s in selected if s["_service"] == "context-mesh" and kind(s) == 3 and s["name"] == "api.request"]
    apis = [s for s in selected if s["_service"] == "insurance-api" and kind(s) == 2]
    parents = bool(selected) and all(not s.get("parentSpanId") or hex_id(s["parentSpanId"], 8) in ids for s in selected)
    api_parent = any(any(hex_id(s.get("parentSpanId", ""), 8) == hex_id(c["spanId"], 8) for c in clients) for s in apis)
    return {"index": index, "trace_id": trace_id, "run_id": run_id, "runtime_version": init["serverInfo"].get("version"),
        "health_tool": tools[0], "mcp_spans": len(mcp), "http_client_spans": len(clients), "api_server_spans": len(apis),
        "all_parent_edges_connected": parents, "api_parent_is_mcp_http_client": api_parent,
        "pass": bool(mcp and clients and apis and parents and api_parent and root_id in ids),
        "spans": [{"service": s["_service"], "name": s["name"], "kind": kind(s), "span_id": hex_id(s["spanId"], 8),
                   "parent_span_id": hex_id(s["parentSpanId"], 8) if s.get("parentSpanId") else None} for s in selected]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mcp", type=local_url, required=True)
    parser.add_argument("--collector", type=local_url, required=True)
    parser.add_argument("--grafana", type=local_url, default="http://localhost/grafana")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.output.exists():
        parser.error("choose a new evidence path")
    result = {"schema": "agent-mcp-e2e-p3-native-trace/v1", "observed_at": datetime.now(timezone.utc).isoformat(),
              "provider_calls": 0, "limits": ["isolated generated MCP/API replicas", "health GET only", "no UI/A2A/LLM", "MCP entry bypasses Gateway"]}
    try:
        result["runs"] = [run(args, i) for i in [1, 2]]
        result["pass"] = all(r["pass"] for r in result["runs"])
    except Exception as exc:
        result.update({"pass": False, "error_type": type(exc).__name__})
    with args.output.open("x") as handle:
        json.dump(result, handle, indent=2)
        handle.write("\n")
    print(json.dumps({"output": str(args.output), "pass": result["pass"], "error_type": result.get("error_type"),
        "runs": [{k: v for k, v in r.items() if k != "spans"} for r in result.get("runs", [])]}))
    return 0 if result["pass"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
