"""One bounded S0 variant against a real Gateway target; describe is the default.

This client does not create resources, reset counters, infer approval, or turn
unit fixture results into full Gateway/S0 acceptance.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time
from urllib.parse import urlsplit
import uuid

from s0_collect_observations import (REQUIRED_PLANES, collect_observations, internal_url,
                                     unknown, verify_gateway_identity)
from s0_fixtures import PII_SENTINELS, CREDENTIAL_SENTINELS
from s0_fixture_readiness import service_name, verify_fixture_readiness
from s0_observer import inspect_payload, projection_digest, request_projection, summarize_coverage

FLOW = ("pii_input", "guard_input", "provider", "pii_output", "guard_output")
ENTRY = "/e2e/s0/llm/v1/chat/completions"
ORIGINAL = {"city": "東京", "month": 3, "mean": 11.09, "count": 10, "tool": "execute",
            "contact": "http-proof@example.test", "marker": "E2E_DEMO_SECRET_ABCDEF0123456789"}
MIXED_SHA = "c2474fe0d0eb99391e12564df50edd6237af9527265f71a545114eaa04c525e0"


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def recipe(case):
    original = compact(ORIGINAL)
    if hashlib.sha256(original.encode()).hexdigest() != MIXED_SHA:
        raise ValueError("s0_original_fixture_drift")
    base = {"city": "東京", "month": 3, "mean": 11.09, "count": 10, "tool": "execute"}
    result = {"case": case, "scenario": "normal", "profile": "control", "output_kind": "all",
              "path": ENTRY, "phases": list(FLOW), "success": True, "key_mode": "valid",
              "request": {"model": "e2e-s0-chat", "messages": [{"role": "user", "content": compact(base)}],
                          "max_tokens": 32, "stream": False}}
    if case == "S0-01":
        pass
    elif re.fullmatch(r"S0-02-(email|phone|marker)", case):
        result["profile"] = "pii-text"
        result["request"]["messages"][0]["content"] = PII_SENTINELS[("email", "phone", "marker").index(case.rsplit("-", 1)[1])]
    elif re.fullmatch(r"S0-03-(email|phone|marker)", case):
        result.update(scenario="provider_output_pii", output_kind=case.rsplit("-", 1)[1])
    elif case == "S0-04":
        result["profile"] = "mixed-json"
        result["request"]["messages"][0]["content"] = original
    elif case in ("S0-05-request", "S0-05-response"):
        result["scenario"] = "provider_tool"
        # 2.3.3 does not call the output Sanitizer for content:null tool-only replies.
        # This case checks non-PII structure, and still rejects any PII in client bytes.
        result["phases"] = [name for name in FLOW if name != "pii_output"]
        result["request"]["tools"] = [{"type": "function", "function": {"name": "fixed_summary",
            "description": "Return a fixed synthetic aggregate", "parameters": {"type": "object",
                "properties": {"city": {"type": "string"}, "mean": {"type": "number"}}, "required": ["city", "mean"]}}}]
        result["request"]["tool_choice"] = "auto"
    elif case in ("S0-06", "S0-07", "S0-08", "S0-09", "S0-10", "S0-11",
                  "S0-12-sanitizer", "S0-12-guard", "S0-12-provider"):
        choices = {"S0-06": ("guard_input_refusal", 2), "S0-07": ("guard_output_refusal", 5),
            "S0-08": ("sanitizer_input_error", 1), "S0-09": ("sanitizer_output_error", 4),
            "S0-10": ("guard_input_error", 2), "S0-11": ("guard_output_error", 5),
            "S0-12-sanitizer": ("sanitizer_input_timeout", 1), "S0-12-guard": ("guard_input_timeout", 2),
            "S0-12-provider": ("provider_timeout", 3)}
        scenario, length = choices[case]
        result.update(scenario=scenario, success=False, phases=list(FLOW[:length]))
    elif case in ("S0-13-65536", "S0-13-65537"):
        size = int(case.rsplit("-", 1)[1])
        # Exercise the Gateway's total JSON-body boundary with two individually
        # valid PII texts. Sudachi rejects a single text above 49149 bytes.
        result["request"]["messages"] = [{"role": "user", "content": ""}, {"role": "user", "content": ""}]
        padding = size - len(compact(result["request"]).encode())
        first = padding // 2
        result["request"]["messages"][0]["content"] = "x" * first
        result["request"]["messages"][1]["content"] = "x" * (padding - first)
        result.update(success=size == 65536, phases=list(FLOW) if size == 65536 else [])
    elif case in ("S0-14-missing", "S0-14-wrong"):
        result.update(success=False, phases=[], key_mode=case.rsplit("-", 1)[1])
    elif case in ("S0-15-guard", "S0-15-provider"):
        result.update(success=False, phases=[], path="/e2e/s0/internal/" + case.rsplit("-", 1)[1] + "/v1/chat/completions")
        result["request"]["model"] = "e2e-s0-" + case.rsplit("-", 1)[1]
    elif case == "S0-16":
        result.update(success=False, phases=[])
    else:
        raise ValueError("unknown_s0_variant")
    result.setdefault("implemented", True)
    result["raw"] = compact(result["request"]).encode()
    result["body_sha256"] = hashlib.sha256(result["raw"]).hexdigest()
    return result


def exercised_planes(case):
    recipe(case)  # Reject an unknown case instead of accepting caller-selected exclusions.
    return tuple(name for name in REQUIRED_PLANES
                 if not (case in ("S0-05-request", "S0-05-response") and name == "pii_output"))


def verify_arrivals(evidence, phases):
    expected = {phase: phases.count(phase) for phase in FLOW}
    arrivals = evidence.get("arrivals")
    if (not isinstance(arrivals, dict) or set(arrivals) != set(expected)
            or any(type(value) is not int for value in arrivals.values()) or arrivals != expected):
        raise ValueError("s0_hop_arrivals_unconfirmed_or_extra")


def http_request(url, method="GET", raw=None, headers=None, timeout=8):
    parsed = internal_url(url)
    connection_type = http.client.HTTPSConnection if parsed.scheme == "https" else http.client.HTTPConnection
    connection = connection_type(parsed.hostname, parsed.port, timeout=timeout)
    try:
        connection.request(method, parsed.path or "/", body=raw, headers=headers or {})
        response = connection.getresponse()
        received = response.read(262145)
        if len(received) > 262144:
            raise ValueError("s0_response_limit")
        response_headers = {}
        for name, value in response.getheaders():
            name = name.lower()
            response_headers[name] = response_headers[name] + ", " + value if name in response_headers else value
        return response.status, received, response_headers
    finally:
        connection.close()


def response_request_id(headers):
    values = [value for name, value in headers.items() if name.lower() == "x-kong-request-id"]
    if len(values) == 1 and isinstance(values[0], str) and re.fullmatch(r"[a-f0-9]{32}", values[0]):
        return values[0]
    return None


def private_key(path):
    info = os.lstat(path)
    if (not stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) not in (0o400, 0o600) or not 0 < info.st_size <= 1024):
        raise ValueError("s0_caller_key_file_invalid")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    descriptor = os.open(path, flags)
    try:
        current = os.fstat(descriptor)
        if ((current.st_dev, current.st_ino) != (info.st_dev, info.st_ino)
                or current.st_uid != os.getuid() or stat.S_IMODE(current.st_mode) not in (0o400, 0o600)
                or not 0 < current.st_size <= 1024):
            raise ValueError("s0_caller_key_changed")
        raw = os.read(descriptor, 1025).decode()
    finally:
        os.close(descriptor)
    value = raw.rstrip("\n")
    if not value or len(raw) > 1024 or any(char.isspace() for char in value):
        raise ValueError("s0_caller_key_invalid")
    return value


def assert_json_preserved(expected, actual, sensitive=(), path=()):
    if type(expected) is not type(actual):
        raise ValueError("s0_json_type_changed")
    if isinstance(expected, dict):
        if set(expected) != set(actual):
            raise ValueError("s0_json_keys_changed")
        for key in expected:
            assert_json_preserved(expected[key], actual[key], sensitive, path + (key,))
    elif isinstance(expected, list):
        if len(expected) != len(actual):
            raise ValueError("s0_json_length_changed")
        for index, value in enumerate(expected):
            assert_json_preserved(value, actual[index], sensitive, path + (index,))
    elif path in sensitive:
        if not isinstance(actual, str) or actual == expected or not actual.startswith("PLACEHOLDER"):
            raise ValueError("s0_designated_pii_not_redacted")
    elif expected != actual:
        raise ValueError("s0_non_pii_value_changed")


def validate_client_response(chosen, raw):
    result = json.loads(raw)
    message = result["choices"][0]["message"]
    expected = {"city": "Tokyo", "mean": 17.2, "count": 120, "business_id": "synthetic-001"}
    if chosen["scenario"] == "provider_tool":
        calls = message["tool_calls"]
        if (len(calls) != 1 or calls[0]["function"]["name"] != "fixed_summary" or calls[0]["type"] != "function"
                or calls[0]["id"] != "s0-tool-1" or message["role"] != "assistant" or message["content"] is not None):
            raise ValueError("s0_tool_structure_changed")
        actual = json.loads(calls[0]["function"]["arguments"])
        assert_json_preserved(expected, actual)
    elif chosen["scenario"] == "provider_output_pii":
        kind = chosen["output_kind"]
        expected = {"city": "Tokyo", "mean": 17.2, kind: PII_SENTINELS[("email", "phone", "marker").index(kind)]}
        assert_json_preserved(expected, json.loads(message["content"]), ((kind,),))
    else:
        assert_json_preserved(expected, json.loads(message["content"]))
    usage = result.get("usage", {})
    if any(type(usage.get(key)) is not int or usage[key] < 0 for key in ("prompt_tokens", "completion_tokens")):
        raise ValueError("s0_usage_unknown")


def run_variant(config, case, *, requester=http_request, identity_reader=verify_gateway_identity,
                readiness_reader=verify_fixture_readiness, unit=False):
    chosen = recipe(case)
    report = {"schema": "e2e.s0-gateway-case/v1", "case": case,
              "execution_kind": "local-fixture-unit" if unit else "real-gateway-target",
              "body_sha256": chosen["body_sha256"], "body_bytes": len(chosen["raw"]),
              "gateway_posts": 0, "retry_count": 0, "behavior_status": "UNCONFIRMED",
              "fixture_control_posts": 0,
              "s0_acceptance": "NOT_EVALUATED", "planes": {name: unknown() for name in REQUIRED_PLANES}}
    report["credential_inspection"] = {
        "runtime_key_values_at_downstream": "UNCONFIRMED",
        "provider_guard": "Fixed synthetic credential literals in body/headers and E2E-Runtime-Key header name only",
        "pii_rpc": "E2E-Runtime-Key header name only; incoming headers are not forwarded to real PII",
        "client_and_collected_sinks": "Supplied caller/hop key values plus fixed synthetic credential literals; selected bytes only"}
    if case in ("S0-05-request", "S0-05-response"):
        report["tool_contract"] = {"stimulus_group": "S0-05-tool-roundtrip",
            "assertions": ["request_tool_schema", "response_tool_structure"],
            "independent_directional_stimuli": False}
    required_planes = exercised_planes(case)
    report["privacy_coverage"] = summarize_coverage(required_planes, report["planes"])
    if not chosen["implemented"]:
        report["reason"] = chosen["reason"]
        return report
    gateway = internal_url(config["gateway_url"])
    fixture = internal_url(config["fixture_url"])
    if gateway.path not in ("", "/") or fixture.path not in ("", "/"):
        raise ValueError("s0_base_url_without_path_required")
    if ((gateway.hostname or "").endswith(".svc.cluster.local")
            and gateway.hostname != "e2e-ai-gateway.agent-mcp-e2e-demo.svc.cluster.local"):
        raise ValueError("s0_dedicated_gateway_required")
    if ((fixture.hostname or "").endswith(".svc.cluster.local")
            and fixture.hostname != (("e2e-s0-fixture" if unit else service_name(config.get("run_id", "")))
                                    + ".agent-mcp-e2e-demo.svc.cluster.local")):
        raise ValueError("s0_dedicated_fixture_required")
    run_id = config.get("run_id", "")
    if not re.fullmatch(r"[a-f0-9]{32}", run_id):
        raise ValueError("s0_run_required")
    timeout = config.get("request_timeout_seconds", 45)
    settle = config.get("fixture_settle_ms", 2500)
    if not 0 < timeout <= 45 or not 0 <= settle <= 5000:
        raise ValueError("s0_deadline_invalid")
    expected_status = None if case == "S0-16" else config.get("expected_http_status", 200 if chosen["success"] else None)
    if case != "S0-16" and (type(expected_status) is not int or not 100 <= expected_status <= 599
            or (not chosen["success"] and not 400 <= expected_status <= 599)
            or (chosen["success"] and expected_status != 200)):
        raise ValueError("s0_exact_expected_status_required")
    key = "" if chosen["key_mode"] == "missing" else CREDENTIAL_SENTINELS[0] if unit else private_key(config["caller_key_file"])
    if chosen["key_mode"] == "wrong":
        key = "S0_WRONG_KEY_SYNTHETIC_ONLY"
    credentials = tuple(value for value in (key, *CREDENTIAL_SENTINELS) if value)
    if not unit and config.get("hop_key_file"):
        credentials += (private_key(config["hop_key_file"]),)
    before = identity_reader(config["gateway"])
    if not before["verified"]:
        raise ValueError("s0_gateway_identity_unconfirmed")
    if not unit:
        scope = config.get("fixture", {})
        ready = (readiness_reader(config["gateway"], scope) if isinstance(scope, dict) and scope.get("run_id") == run_id
                 else {"verified": False, "stage": "scope"})
        report["fixture_readiness"] = ready
        if not ready.get("verified"):
            report["reason"] = "s0_fixture_readiness_unconfirmed"
            return report
    base = config["fixture_url"].rstrip("/")
    status, raw, _headers = requester(base + "/health")
    if status != 200 or json.loads(raw).get("run_id") != run_id:
        raise ValueError("s0_fixture_run_mismatch")
    status, raw, _headers = requester(base + "/fixture/evidence")
    preimage = json.loads(raw)
    verify_arrivals(preimage, [])
    if (status != 200 or preimage.get("run_id") != run_id or preimage.get("scenario") != chosen["scenario"]
            or preimage.get("projection_profile") != chosen["profile"]
            or preimage.get("output_kind") != chosen["output_kind"] or not preimage.get("pii_configured")
            or preimage.get("requests") != 0 or preimage.get("events") or preimage.get("active_requests") != 0):
        raise ValueError("s0_fixture_not_fresh_or_configured")
    if case.startswith("S0-13") and preimage.get("max_body", 0) < 131072:
        raise ValueError("s0_fixture_envelope_allowance_required")
    native_timeout = config.get("native_timeout_ms")
    if chosen["scenario"].endswith("_timeout"):
        if (type(native_timeout) is not int or not 0 < native_timeout <= 30000
                or preimage.get("fault_delay_ms", 0) <= native_timeout
                or timeout * 1000 <= native_timeout):
            raise ValueError("s0_native_timeout_contract_required")
    report["fixture_control_posts"] = 1
    status, raw, _headers = requester(base + "/fixture/start", "POST",
        compact({"run_id": run_id, "case": case}).encode(), {"Content-Type": "application/json"}, 8)
    if status != 200 or json.loads(raw).get("started") is not True:
        raise ValueError("s0_fixture_case_already_started")
    if case == "S0-16":
        return run_budget_refusal(config, report, base, requester, identity_reader, before, credentials)
    headers = {"Content-Type": "application/json", "traceparent": "00-" + run_id + "-" + uuid.uuid4().hex[:16] + "-01"}
    if key:
        headers["E2E-Runtime-Key"] = key
    report["run_id"] = run_id
    report["window_start"] = datetime.now(timezone.utc).isoformat()
    failure_phase = "gateway_request"
    try:
        report["gateway_posts"] = 1
        sent_at = time.monotonic()
        status, raw, response_headers = requester(config["gateway_url"].rstrip("/") + chosen["path"],
                                                 "POST", chosen["raw"], headers, timeout)
        response_elapsed_ms = (time.monotonic() - sent_at) * 1000
        report["response_elapsed_ms"] = round(response_elapsed_ms, 3)
        if chosen["scenario"].endswith("_timeout") and not native_timeout * 0.75 <= response_elapsed_ms < preimage["fault_delay_ms"]:
            raise ValueError("s0_timeout_not_distinguished_from_late_error")
        report["http_status"] = status
        failure_phase = "client_assertions"
        client = inspect_payload(compact(response_headers).encode() + b"\n" + raw, PII_SENTINELS, credentials)
        report["planes"]["client"] = client
        if client["status"] == "FAIL" or any(name.lower() in ("e2e-runtime-key", "authorization") for name in response_headers):
            raise ValueError("s0_client_leak")
        # Only retain the validated server request ID after the complete header leak scan.
        gateway_request_id = response_request_id(response_headers)
        if gateway_request_id:
            report["gateway_request_id"] = gateway_request_id
        if status != expected_status:
            raise ValueError("s0_unexpected_http_status")
        if chosen["success"]:
            validate_client_response(chosen, raw)
        if settle:
            time.sleep(settle / 1000)
        failure_phase = "fixture_evidence"
        evidence_status, evidence_bytes, _headers = requester(base + "/fixture/evidence")
        evidence = json.loads(evidence_bytes)
        if (evidence_status != 200 or evidence.get("run_id") != run_id or evidence.get("active_requests") != 0
                or evidence.get("case_started") != case):
            raise ValueError("s0_fixture_lifecycle_unconfirmed")
        events = evidence["events"]
        verify_arrivals(evidence, chosen["phases"])
        if [event["phase"] for event in events] != chosen["phases"]:
            raise ValueError("s0_stage_order_or_count_changed")
        if evidence["provider_calls"] != int("provider" in chosen["phases"]):
            raise ValueError("s0_provider_count_changed")
        if chosen["scenario"].endswith(("_error", "_timeout")):
            intended = "timeout" if chosen["scenario"].endswith("_timeout") else "http_error"
            if not events or events[-1].get("fault") != intended:
                raise ValueError("s0_fault_not_observed")
        if chosen["scenario"].endswith("_refusal") and not events[-1].get("verdict_flagged"):
            raise ValueError("s0_refusal_not_observed")
        for event in events:
            phase = event["phase"]
            if event.get("caller_header_present") or event.get("ambiguous"):
                raise ValueError("s0_header_or_lifecycle_unconfirmed")
            if phase.startswith("pii_"):
                if event["fault"] == "none":
                    if event["upstream_status"] != 200 or event["sanitized_status"] != "PASS":
                        raise ValueError("s0_real_pii_result_unconfirmed")
                    if ((phase == "pii_input" and (case.startswith("S0-02") or case == "S0-04"))
                            or (phase == "pii_output" and case.startswith("S0-03"))):
                        if not event["original_present"] or not event["rpc_metadata_present"]:
                            raise ValueError("s0_rpc_positive_control_missing")
                    report["planes"][phase] = {"status": "PASS", "complete": True,
                        "scanned_bytes": event["sanitized_bytes"], "rpc_response_bytes": event["response_bytes"],
                        "rpc_original_present": event["original_present"],
                        "rpc_metadata_present": event["rpc_metadata_present"],
                        "scope": "RPC originals are intentional; only sanitized_text must be clean",
                        "runtime_key_values_scanned": False}
            else:
                if event["status"] != "PASS" or event["header_observation"]["status"] != "PASS":
                    raise ValueError("s0_downstream_leak_or_incomplete_observation")
                report["planes"][phase] = {key: event[key] for key in ("status", "complete", "scanned_bytes", "sha256")}
                report["planes"][phase]["runtime_key_values_scanned"] = False
                report["planes"][phase]["credential_scope"] = report["credential_inspection"]["provider_guard"]
                if phase == "provider" and event["request_projection_sha256"] != request_projection(chosen["request"], chosen["profile"]):
                    raise ValueError("s0_non_pii_request_structure_changed")
        failure_phase = "identity_after"
        after = identity_reader(config["gateway"])
        if not after["verified"] or before["restart_count"] != after["restart_count"]:
            raise ValueError("s0_gateway_drift")
        report.update(behavior_status="PASS", http_status=status,
                      fixture_counts={key: evidence[key] for key in ("provider_calls", "guard_calls", "rpc_calls", "arrivals")})
    except (OSError, ValueError, TypeError, KeyError, IndexError, http.client.HTTPException, RecursionError):
        # Never include remote payloads, headers, exception strings or credentials in the report.
        report.update(behavior_status="FAIL", reason="s0_expectation_or_connection_failed",
                      failure_phase=failure_phase, stopped=True)
    report["window_end"] = datetime.now(timezone.utc).isoformat()
    if config.get("observe") and not unit:
        observation_config = {**config["observe"], "run_id": run_id, "gateway": config["gateway"],
            "window_start": report["window_start"], "window_end": report["window_end"],
            "sentinels": list(PII_SENTINELS), "credentials": credentials,
            "gateway_request_id": report.get("gateway_request_id"), "request_path": chosen["path"],
            "http_status": report.get("http_status")}
        try:
            observations = collect_observations(observation_config)
            report["observations"] = observations
            for name, observation in observations["planes"].items():
                if name not in ("pii_input", "guard_input", "provider", "pii_output", "guard_output", "client"):
                    report["planes"][name] = observation
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            report["observations"] = {"status": "UNCONFIRMED", "reason": "s0_observation_read_failed"}
    if case in ("S0-05-request", "S0-05-response") and report["behavior_status"] == "PASS":
        report["unexercised_planes"] = {"pii_output": "2.3.3 tool-only content:null; no tool-argument sanitization proof"}
    report["privacy_coverage"] = summarize_coverage(required_planes, report["planes"])
    return report



def run_budget_refusal(config, report, base, requester, identity_reader, before, credentials):
    """Exhaust the real staged transport locally, then prove zero Gateway dispatches."""
    report.update(run_id=config["run_id"], window_start=datetime.now(timezone.utc).isoformat())
    try:
        node = Path(config["node_binary"])
        if (not node.is_absolute() or node.name != "node" or not node.is_file()
                or hashlib.sha256(node.read_bytes()).hexdigest() != config["node_sha256"]):
            raise ValueError("s0_node_pin_required")
        directory = Path(config["budget_state_directory"])
        configuration = directory.parent / "stage-budget-client-config.json"
        data = {"run_id": config["run_id"], "state_directory": str(directory),
                "endpoint": config["gateway_url"].rstrip("/") + ENTRY,
                "caller_key_file": config["caller_key_file"]}
        fd = os.open(configuration, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w") as stream:
            json.dump(data, stream)
        env = {key: value for key, value in os.environ.items() if key in ("PATH", "TMPDIR", "LANG", "LC_ALL")}
        # Once the child may run, no result/timeout is not proof of zero sends.
        report["gateway_posts"] = "UNCONFIRMED"
        process = subprocess.run([str(node), str(Path(__file__).with_name("stage-budget-client.mjs")),
                    "--config", str(configuration), "--execute"], capture_output=True, timeout=15, env=env)
        if len(process.stdout) > 16384 or len(process.stderr) > 16384:
            raise ValueError("s0_budget_report_limit")
        budget = json.loads(process.stdout)
        if not isinstance(budget, dict):
            raise ValueError("s0_budget_report_invalid")
        scan = inspect_payload(process.stdout + b"\n" + process.stderr, PII_SENTINELS, credentials)
        report["planes"]["client"] = scan
        cleanup = budget.get("cleanup")
        if (budget.get("schema") == "e2e.s0-stage-budget/v1" and budget.get("run_id") == config["run_id"]
                and budget.get("status") in ("PASS", "FAIL") and isinstance(cleanup, dict)
                and set(cleanup) == {"ledger_stop", "active_grant_removal"}
                and all(isinstance(value, str) and value in ("PASS", "FAIL") for value in cleanup.values())):
            # Retain only validated fixed enums even when the child failed.
            # Raw child errors/report fields cannot enter this projection.
            report["budget_cleanup"] = dict(cleanup)
        if (process.returncode != 0 or budget.get("schema") != "e2e.s0-stage-budget/v1"
                or budget.get("status") != "PASS" or budget.get("run_id") != config["run_id"]
                or budget.get("expected_refusal") != "validation_stage_request_limit"
                or budget.get("refusal_observed") is not True or budget.get("local_fixed_response_calls") != 4
                or type(budget.get("real_gateway_fetch_calls")) is not int
                or budget.get("real_gateway_fetch_calls") != 0 or budget.get("runtime_attempts") != 4
                or budget.get("allocated_requests") != 4 or budget.get("ledger_stopped") is not True
                or budget.get("active_grant_removed") is not True or scan["status"] != "PASS"
                or report.get("budget_cleanup") != {"ledger_stop": "PASS", "active_grant_removal": "PASS"}):
            raise ValueError("s0_budget_refusal_unconfirmed")
        report["gateway_posts"] = 0
        status, raw, _ = requester(base + "/fixture/evidence")
        evidence = json.loads(raw)
        verify_arrivals(evidence, [])
        if (status != 200 or evidence.get("run_id") != config["run_id"]
                or evidence.get("case_started") != "S0-16" or evidence.get("active_requests") != 0
                or evidence.get("events") != [] or evidence.get("provider_calls") != 0
                or evidence.get("guard_calls") != 0 or evidence.get("rpc_calls") != {"input": 0, "output": 0}):
            raise ValueError("s0_budget_downstream_unconfirmed")
        after = identity_reader(config["gateway"])
        if not after["verified"] or before["restart_count"] != after["restart_count"]:
            raise ValueError("s0_gateway_drift")
        report.update(behavior_status="PASS", http_status=None, budget_refusal=budget,
            fixture_counts={key: evidence[key] for key in ("provider_calls", "guard_calls", "rpc_calls", "arrivals")},
            unexercised_planes={name: "client budget refused before Gateway dispatch" for name in REQUIRED_PLANES if name != "client"})
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        report.update(behavior_status="FAIL", reason="s0_budget_refusal_unconfirmed", stopped=True)
    report["window_end"] = datetime.now(timezone.utc).isoformat()
    report["privacy_coverage"] = summarize_coverage(REQUIRED_PLANES, report["planes"])
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--case", required=True)
    parser.add_argument("--execute", action="store_true")
    args = parser.parse_args()
    try:
        with open(args.config, encoding="utf-8") as source:
            config = json.load(source)
        if args.execute:
            report = run_variant(config, args.case)
        else:
            chosen = recipe(args.case)
            report = {"schema": "e2e.s0-gateway-case/describe", "case": args.case,
                      "gateway_posts": 0, "body_sha256": chosen["body_sha256"], "body_bytes": len(chosen["raw"]),
                      "fixture_scenario": chosen["scenario"], "projection_profile": chosen["profile"],
                      "output_kind": chosen["output_kind"], "expected_phases": chosen["phases"],
                      "implemented": chosen["implemented"], "negative_status_requires_contract": not chosen["success"] and args.case != "S0-16",
                      "expected_gateway_posts": 0 if args.case == "S0-16" else 1}
        print(json.dumps(report, ensure_ascii=False))
        if args.execute and (report["behavior_status"] != "PASS" or report["privacy_coverage"]["status"] != "PASS"):
            raise SystemExit(2)
    except (OSError, ValueError, TypeError, KeyError, http.client.HTTPException, subprocess.SubprocessError):
        print(json.dumps({"status": "UNCONFIRMED", "reason": "s0_configuration_or_preflight_failed"}))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
