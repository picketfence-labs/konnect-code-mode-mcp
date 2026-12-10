"""Bounded S0 read-only connections; never exports raw logs or trace payloads."""
import argparse
import base64
from datetime import datetime, timezone
import http.client
import json
import re
import subprocess
from urllib.parse import urlencode, urlsplit

from s0_observer import inspect_payload, summarize_coverage

NAMESPACE = "agent-mcp-e2e-demo"
LIMIT = 1048576
REQUIRED_PLANES = ("pii_input", "guard_input", "provider", "pii_output", "guard_output", "client",
                   "dp_stdout", "dp_access", "dp_error", "loki", "tempo", "konnect_analytics")


def unknown():
    return {"status": "UNCONFIRMED", "complete": False, "scanned_bytes": 0}


def internal_url(raw):
    url = urlsplit(raw)
    host = url.hostname or ""
    if (url.scheme not in ("http", "https") or url.username or url.password or url.query or url.fragment
            or not (host in ("localhost", "127.0.0.1", "::1") or host.endswith(".svc.cluster.local"))):
        raise ValueError("s0_internal_url_required")
    return url


def get_bytes(raw_url, *, headers=None, timeout=8, limit=LIMIT):
    url = internal_url(raw_url.split("?", 1)[0])
    connection_type = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    connection = connection_type(url.hostname, url.port, timeout=timeout)
    try:
        # Internal URL validation above intentionally separates a generated query from its authority.
        path = raw_url.split(url.netloc, 1)[1] or "/"
        connection.request("GET", path, headers={"Accept": "application/json", **(headers or {})})
        response = connection.getresponse()
        raw = response.read(limit + 1)
        return response.status, raw, len(raw) <= limit
    finally:
        connection.close()


def command(argv):
    result = subprocess.run(argv, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=10, check=False)
    return result.returncode, result.stdout


def validate_scope(scope):
    if scope.get("context") != "minikube" or scope.get("namespace") != NAMESPACE:
        raise ValueError("s0_gateway_scope_required")
    if not re.fullmatch(r"e2e-ai-gateway-[a-z0-9-]+", scope.get("pod", "")):
        raise ValueError("s0_gateway_pod_required")
    if not re.fullmatch(r"[a-f0-9-]{36}", scope.get("pod_uid", "")):
        raise ValueError("s0_gateway_uid_required")
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,62}", scope.get("container", "")):
        raise ValueError("s0_gateway_container_required")
    if not re.fullmatch(r"[^\s]+@sha256:[a-f0-9]{64}", scope.get("image", "")):
        raise ValueError("s0_gateway_image_digest_required")
    return ["kubectl", "--context", "minikube", "--namespace", NAMESPACE, "--request-timeout=8s"]


def verify_gateway_identity(scope, runner=command):
    prefix = validate_scope(scope)
    container = scope["container"]
    selector = ('{.metadata.uid}{"\\n"}{.spec.containers[?(@.name=="' + container + '")].image}'
                '{"\\n"}{.status.containerStatuses[?(@.name=="' + container + '")].restartCount}')
    try:
        code, raw = runner(prefix + ["get", "pod", scope["pod"], "-o=jsonpath=" + selector])
    except (OSError, subprocess.SubprocessError):
        code, raw = 1, b""
    fields = raw.decode(errors="replace").splitlines() if code == 0 and len(raw) < 8192 else []
    try:
        code2, endpoints = runner(prefix + ["get", "endpointslice", "-l", "kubernetes.io/service-name=e2e-ai-gateway",
            '-o=jsonpath={range .items[*].endpoints[*]}{.targetRef.uid}{" "}{.conditions.ready}{"\\n"}{end}'])
    except (OSError, subprocess.SubprocessError):
        code2, endpoints = 1, b""
    ready = [line.split()[0] for line in endpoints.decode(errors="replace").splitlines()
             if len(line.split()) == 2 and line.split()[1] == "true"] if code2 == 0 and len(endpoints) < 8192 else []
    verified = (len(fields) == 3 and fields[0] == scope["pod_uid"] and fields[1] == scope["image"]
                and fields[2].isdigit() and ready and set(ready) == {scope["pod_uid"]})
    return {"verified": bool(verified), "restart_count": int(fields[2]) if verified else None,
            "pod_uid": scope["pod_uid"], "image": scope["image"],
            "scope": "Pod UID/image and ready EndpointSlice target, not CP policy or image binary provenance"}


def parse_time(value):
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("s0_utc_window_required")
    return parsed.astimezone(timezone.utc)


def otlp_id(value, size):
    if not isinstance(value, str):
        return None
    if re.fullmatch(r"[a-fA-F0-9]{" + str(size * 2) + "}", value):
        decoded = bytes.fromhex(value)
    else:
        try:
            decoded = base64.b64decode(value, validate=True)
        except ValueError:
            return None
    return decoded.hex() if len(decoded) == size and any(decoded) else None


def trace_correlation(body, run_id):
    """Check returned OTLP spans, not IDs echoed in an error or an attribute."""
    summary = {"span_count": 0, "gateway_span_count": 0, "correlated": False}
    if not isinstance(body, dict):
        return summary
    groups = body.get("batches", body.get("resourceSpans"))
    if not isinstance(groups, list) or not groups:
        return summary
    valid = True
    for group in groups:
        if not isinstance(group, dict):
            return summary
        if not isinstance(group.get("resource"), dict):
            return summary
        resource = group["resource"].get("attributes", [])
        if not isinstance(resource, list) or any(not isinstance(item, dict) for item in resource):
            return summary
        attributes = {}
        for item in resource:
            key, value = item.get("key"), item.get("value")
            if not isinstance(key, str) or not isinstance(value, dict) or key in attributes:
                return summary
            attributes[key] = value.get("stringValue")
        scopes = group.get("scopeSpans", group.get("instrumentationLibrarySpans"))
        if not isinstance(scopes, list):
            return summary
        for scope in scopes:
            if not isinstance(scope, dict) or not isinstance(scope.get("spans"), list):
                return summary
            for span in scope["spans"]:
                summary["span_count"] += 1
                if not isinstance(span, dict):
                    return summary
                same_trace = otlp_id(span.get("traceId"), 16) == run_id
                valid_span = otlp_id(span.get("spanId"), 8) is not None
                same_project = attributes.get("project") == NAMESPACE
                valid &= same_trace and valid_span and same_project
                if same_trace and valid_span and same_project and attributes.get("service.name") in ("ai-gateway", "kong-gateway"):
                    summary["gateway_span_count"] += 1
    summary["correlated"] = bool(valid and summary["gateway_span_count"])
    return summary


def access_correlation(lines, request_id, path, status):
    """Match the response ID to one default Kong access record, not any echoed ID."""
    if not isinstance(request_id, str) or not re.fullmatch(r"[a-f0-9]{32}", request_id):
        return 0
    if path not in ("/e2e/s0/llm/v1/chat/completions", "/e2e/s0/internal/guard/v1/chat/completions",
                    "/e2e/s0/internal/provider/v1/chat/completions") or type(status) is not int or not 100 <= status <= 599:
        return 0
    pattern = re.compile(r'^\S+ - \S+ \[[^\]\r\n]+\] "POST ' + re.escape(path)
                         + r' HTTP/[0-9.]+" ' + str(status)
                         + r' [0-9]+ "[^"\r\n]*" "[^"\r\n]*" kong_request_id: "' + request_id + r'"$')
    return sum(bool(pattern.fullmatch(line)) for line in lines)


def loki_log_records(values, start, end):
    """Decode one Docker log envelope; keep malformed/partial records incomplete."""
    records, access_records = [], []
    diagnostics = {"plain_lines": 0, "docker_lines": 0, "invalid_envelopes": 0,
                   "stdout_lines": 0, "stderr_lines": 0}

    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate_log_envelope_key")
            result[key] = value
        return result

    for line in values:
        if not isinstance(line, str):
            diagnostics["invalid_envelopes"] += 1
            continue
        try:
            body = json.loads(line, object_pairs_hook=unique_object)
        except ValueError:
            # Ordinary access text is not JSON; malformed JSON cannot be an envelope.
            if line.lstrip().startswith("{"):
                diagnostics["invalid_envelopes"] += 1
                continue
            body = None
        if isinstance(body, dict) and "log" in body and ("stream" in body or "time" in body):
            try:
                if (set(body) != {"log", "stream", "time"} or not isinstance(body["log"], str)
                        or body["stream"] not in ("stdout", "stderr") or not isinstance(body["time"], str)
                        or not start <= parse_time(body["time"]) <= end):
                    raise ValueError("invalid_log_envelope")
                text = body["log"].removesuffix("\n")
                if not text or "\n" in text or "\r" in text:
                    raise ValueError("partial_or_multiline_log_envelope")
            except (ValueError, TypeError):
                diagnostics["invalid_envelopes"] += 1
                continue
            diagnostics["docker_lines"] += 1
            diagnostics[body["stream"] + "_lines"] += 1
            records.append(text)
            if body["stream"] == "stdout":
                access_records.append(text)
        else:
            diagnostics["plain_lines"] += 1
            records.append(line)
            access_records.append(line)
    return records, access_records, diagnostics


def collect_observations(config, *, runner=command, getter=get_bytes):
    run_id = config.get("run_id", "")
    if not re.fullmatch(r"[a-f0-9]{32}", run_id):
        raise ValueError("s0_run_required")
    start, end = parse_time(config["window_start"]), parse_time(config["window_end"])
    if not 0 <= (end - start).total_seconds() <= 600:
        raise ValueError("s0_bounded_window_required")
    # Do not turn a collector into a broad historical log reader.
    now = datetime.now(timezone.utc)
    if (now - start).total_seconds() > 900 or (end - now).total_seconds() > 5:
        raise ValueError("s0_current_run_window_required")
    markers = tuple(config.get("sentinels", ()))
    credentials = tuple(config.get("credentials", ()))
    if not markers:
        raise ValueError("s0_synthetic_markers_required")
    planes = {name: unknown() for name in REQUIRED_PLANES}
    identity = verify_gateway_identity(config["gateway"], runner)
    if not identity["verified"]:
        return {"schema": "e2e.s0-observation/v1", "run_id": run_id, "identity": identity,
                "planes": planes, "coverage": summarize_coverage(REQUIRED_PLANES, planes)}
    scope = config["gateway"]
    prefix = validate_scope(scope)
    try:
        code, raw = runner(prefix + ["logs", scope["pod"], "-c", scope["container"], "--timestamps=true",
            "--since-time=" + config["window_start"], "--limit-bytes=" + str(LIMIT)])
    except (OSError, subprocess.SubprocessError):
        code, raw = 1, b""
    selected, timestamp_complete = [], True
    if code == 0 and len(raw) <= LIMIT:
        for line in raw.splitlines():
            try:
                timestamp, text = line.split(b" ", 1)
                when = parse_time(timestamp.decode())
                if start <= when <= end:
                    selected.append(text)
            except (ValueError, UnicodeDecodeError):
                timestamp_complete = False
                selected.append(line)
    after = verify_gateway_identity(scope, runner)
    stable = after["verified"] and identity["restart_count"] == after["restart_count"]
    data = b"\n".join(selected)
    access_args = (config.get("gateway_request_id"), config.get("request_path"), config.get("http_status"))
    access_matches = access_correlation([line.decode(errors="replace") for line in selected], *access_args)
    matched_run = run_id.encode() in data
    matched = matched_run or access_matches == 1
    planes["dp_stdout"] = inspect_payload(data, markers, credentials, complete=bool(code == 0 and len(raw) < LIMIT
        and timestamp_complete and stable and matched))
    planes["dp_stdout"]["scope"] = "selected Pod current log stream/window; other files/rotation/export routes not proven"
    diagnostics = {"pod_stable": stable, "stdout_run_seen": matched_run,
                   "stdout_access_matches": access_matches, "stdout_limit_reached": len(raw) >= LIMIT}
    for kind in ("loki", "tempo"):
        base = config.get(kind + "_url")
        if not base:
            continue
        internal_url(base)
        try:
            if kind == "loki":
                selector = '{namespace="' + NAMESPACE + '",pod="' + scope["pod"] + '"}'
                query = urlencode({"query": selector, "start": int(start.timestamp() * 1e9),
                                   "end": int(end.timestamp() * 1e9), "limit": 500, "direction": "forward"})
                url = base.rstrip("/") + "/loki/api/v1/query_range?" + query
            else:
                url = base.rstrip("/") + "/api/traces/" + run_id
            status, received, bounded = getter(url)
            if status != 200 or not bounded:
                continue
            body = json.loads(received)
            if kind == "loki":
                if body.get("status") != "success" or body.get("data", {}).get("resultType") != "streams":
                    continue
                values = [value[1] for stream in body["data"]["result"] for value in stream.get("values", [])]
                records, access_records, formats = loki_log_records(values, start, end)
                payload = "\n".join(records).encode()
                loki_access_matches = access_correlation(access_records, *access_args)
                complete = (len(values) < 500 and not formats["invalid_envelopes"]
                            and (run_id.encode() in payload or loki_access_matches == 1) and stable)
                # Labels and other response fields can also carry a leaked value.
                planes[kind] = inspect_payload(received, markers, credentials, complete=complete)
                diagnostics["loki"] = {"line_count": len(values), "run_seen": run_id.encode() in payload,
                                       "access_matches": loki_access_matches, "limit_reached": len(values) >= 500,
                                       "formats": formats}
            else:
                correlation = trace_correlation(body, run_id)
                diagnostics["tempo"] = correlation
                planes[kind] = inspect_payload(received, markers, credentials,
                                               complete=bool(correlation["correlated"] and stable))
            planes[kind]["scope"] = "returned query only; pipeline routing, sampling and retention require separate verification"
        except (OSError, ValueError, TypeError, KeyError, IndexError, http.client.HTTPException, RecursionError):
            pass
    # Missing access/error/analytics planes deliberately remain UNCONFIRMED.
    return {"schema": "e2e.s0-observation/v1", "run_id": run_id, "identity": identity,
            "diagnostics": diagnostics, "planes": planes,
            "coverage": summarize_coverage(REQUIRED_PLANES, planes)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--execute", action="store_true", help="perform scoped read-only connections")
    args = parser.parse_args()
    try:
        with open(args.config, encoding="utf-8") as source:
            config = json.load(source)
        validate_scope(config["gateway"])
        if args.execute:
            if "credentials" in config:
                raise ValueError("do_not_store_keys_in_observation_config")
            if config.get("caller_key_file"):
                from gateway_s0 import private_key
                config["credentials"] = (private_key(config["caller_key_file"]),)
            report = collect_observations(config)
        else:
            report = {"schema": "e2e.s0-observation/describe", "read_connections": False,
                      "planes": list(REQUIRED_PLANES), "run_id": config.get("run_id")}
        print(json.dumps(report, ensure_ascii=False))
        if args.execute and report["coverage"]["status"] != "PASS":
            raise SystemExit(2 if report["coverage"]["status"] == "UNCONFIRMED" else 1)
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        print(json.dumps({"status": "UNCONFIRMED", "reason": "s0_observation_configuration_or_read_failed"}))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
