"""Transport/unit fixtures only: these tests do not claim actual Gateway or NLP acceptance."""
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import base64
import http.client
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

from gateway_s0 import (MIXED_SHA, ORIGINAL, assert_json_preserved, compact, private_key, recipe,
                        response_request_id, run_variant, http_request, verify_arrivals)
from s0_collect_observations import access_correlation, collect_observations, trace_correlation, verify_gateway_identity
from s0_fixtures import FixtureServer, PII_SENTINELS
from s0_observer import projection_digest, request_projection
from s0_pii_relay import PIIRelay, pii_target

RUN = "a" * 32
SCOPE = {"context": "minikube", "namespace": "agent-mcp-e2e-demo", "pod": "e2e-ai-gateway-abc-def",
         "container": "gateway", "pod_uid": "12345678-1234-1234-1234-123456789abc",
         "image": "kong/ai-gateway:2.3.3@sha256:" + "b" * 64}


def request(base, path, payload=None, *, raw=None, headers=None, timeout=1):
    connection = http.client.HTTPConnection("127.0.0.1", base.server_port, timeout=timeout)
    try:
        data = raw if raw is not None else compact(payload).encode() if payload is not None else None
        connection.request("GET" if data is None else "POST", path, body=data, headers={"Content-Type": "application/json", **(headers or {})})
        response = connection.getresponse()
        return response.status, response.read(), dict(response.getheaders())
    finally:
        connection.close()


class QuietHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send(self, status, body):
        raw = body if isinstance(body, bytes) else compact(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass


class PIITransportUnitStub(QuietHandler):
    def do_POST(self):
        raw = self.rfile.read(int(self.headers["Content-Length"]))
        self.server.last_request, self.server.last_headers = raw, dict(self.headers)
        if getattr(self.server, "disconnect", False):
            self.close_connection = True
            return
        body = json.loads(raw)
        text = body["params"]["text"]
        rows = text if isinstance(text, list) else [{"text": text, "msg_id": 1}]
        output = []
        for row in rows:
            sanitized = row["text"]
            found = []
            for index, marker in enumerate(PII_SENTINELS):
                if marker in sanitized:
                    found.append({"original_text": marker})
                    sanitized = sanitized.replace(marker, "PLACEHOLDER_" + str(index))
            output.append({"msg_id": row.get("msg_id", 1), "sanitized_text": sanitized, "analyzer_results": found})
        received = compact({"jsonrpc": "2.0", "id": body["id"], "result": {"text": output}}).encode()
        self.server.last_response = received
        self.send(200, received)


class GatewayTransportUnitStub(QuietHandler):
    """Only exercises harness connections; never used as a Gateway substitute in S0."""
    def end_headers(self):
        for name, value in getattr(self.server, "response_headers", ()):
            self.send_header(name, value)
        super().end_headers()

    def do_POST(self):
        size = int(self.headers["Content-Length"])
        raw = self.rfile.read(size)
        if size > 65536:
            self.send(400, {"error": "unit_body_limit"})
            return
        if self.headers.get("E2E-Runtime-Key") != "S0_CALLER_KEY_SYNTHETIC_ONLY":
            self.send(401, {"error": "unit_auth"})
            return
        if "/internal/" in self.path:
            self.send(403, {"error": "unit_acl"})
            return
        server = self.server
        hop_timeout = 0.04 if server.fixture.scenario.endswith("_timeout") and not getattr(server, "ignore_native_timeout", False) else 1

        def sanitize(relay, value):
            status, raw_rpc, _ = request(relay, "/", {"jsonrpc": "2.0", "id": 23,
                "method": "llm.v1.sanitizePrompt", "params": {"text": value}}, timeout=hop_timeout)
            if status != 200:
                raise ValueError("unit_pii_failed")
            result = json.loads(raw_rpc)
            return result["result"]["text"][0]["sanitized_text"], result

        def guard(body):
            forwarded = {"E2E-Runtime-Key": "S0_CALLER_KEY_SYNTHETIC_ONLY"} if getattr(server, "leak_header", False) else {}
            status, result, _ = request(server.fixture, "/v2/guard", body, headers=forwarded, timeout=hop_timeout)
            if status != 200 or json.loads(result)["flagged"]:
                raise ValueError("unit_guard_failed")

        try:
            body = json.loads(raw)
            body["messages"][0]["content"], rpc = sanitize(server.input_relay, body["messages"][0]["content"])
            if getattr(server, "leak_rpc", False):
                body["copied_rpc"] = rpc
            guard(body)
            status, result, _ = request(server.fixture, "/v1/chat/completions", body, timeout=hop_timeout)
            if status != 200:
                raise ValueError("unit_provider_failed")
            response = json.loads(result)
            message = response["choices"][0]["message"]
            if message.get("tool_calls"):
                function = message["tool_calls"][0]["function"]
                # Match the observed 2.3.3 tool-only path, not an imagined
                # output-argument sanitizer. Any client PII must still fail.
                if getattr(server, "leak_tool_arguments", False):
                    function["arguments"] = compact({"email": PII_SENTINELS[0]})
                guard({"messages": [{"content": None}]})
            else:
                message["content"], _ = sanitize(server.output_relay, message["content"])
                guard({"messages": [{"content": message["content"]}]})
            self.send(200, response)
        except (ValueError, KeyError, TypeError, OSError, http.client.HTTPException):
            self.send(503, {"error": "unit_chain_stopped"})


class ServerTests(unittest.TestCase):
    def start(self, server):
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()

        def stop():
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)
            self.assertFalse(thread.is_alive())
        self.addCleanup(stop)
        return server

    def chain(self, case="S0-01"):
        chosen = recipe(case)
        upstream = self.start(ThreadingHTTPServer(("127.0.0.1", 0), PIITransportUnitStub))
        upstream.daemon_threads = True
        fixture = self.start(FixtureServer("127.0.0.1", 0, RUN, chosen["scenario"],
            pii_url="http://127.0.0.1:" + str(upstream.server_port), projection_profile=chosen["profile"],
            output_kind=chosen["output_kind"], fault_delay_ms=200, max_body=262144))
        input_relay = self.start(PIIRelay(("127.0.0.1", 0), "input", fixture))
        output_relay = self.start(PIIRelay(("127.0.0.1", 0), "output", fixture))
        gateway = self.start(ThreadingHTTPServer(("127.0.0.1", 0), GatewayTransportUnitStub))
        gateway.daemon_threads = True
        gateway.fixture, gateway.input_relay, gateway.output_relay = fixture, input_relay, output_relay
        config = {"run_id": RUN, "gateway_url": "http://127.0.0.1:" + str(gateway.server_port),
                  "fixture_url": "http://127.0.0.1:" + str(fixture.server_port), "gateway": SCOPE,
                  "fixture_settle_ms": 300 if "timeout" in chosen["scenario"] else 0,
                  "native_timeout_ms": 40,
                  "expected_http_status": 200 if chosen["success"] else 401 if case.startswith("S0-14") else
                      403 if case.startswith("S0-15") else 400 if case == "S0-13-65537" else 503}
        identity = lambda _scope: {"verified": True, "restart_count": 0}
        return upstream, fixture, input_relay, output_relay, gateway, config, identity

    def test_harness_retains_request_id_after_leak_scan_and_rejects_duplicate_ids(self):
        for response_headers, expected_id, behavior in (
            ([("X-Kong-Request-Id", "c" * 32)], "c" * 32, "PASS"),
            ([("X-Kong-Request-Id", "c" * 32), ("x-kong-request-id", "d" * 32)], None, "PASS"),
            ([("X-Kong-Request-Id", "c" * 32), ("Authorization", "synthetic-value")], None, "FAIL")):
            with self.subTest(headers=[name for name, _ in response_headers]):
                _, _, _, _, gateway, config, identity = self.chain()
                gateway.response_headers = response_headers
                report = run_variant(config, "S0-01", identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], behavior)
                self.assertEqual(report.get("gateway_request_id"), expected_id)

    def test_rpc_bytes_preserved_with_no_incoming_credentials_forwarded(self):
        upstream, fixture, input_relay, *_ = self.chain("S0-04")
        raw = ('{ "jsonrpc":"2.0", "id":23,"method":"llm.v1.sanitizePrompt", "params":{"text":'
               + json.dumps(compact(ORIGINAL), ensure_ascii=False) + '}}').encode()
        status, received, _ = request(input_relay, "/", raw=raw,
            headers={"Authorization": "synthetic-upstream-must-not-receive", "E2E-Runtime-Key": "synthetic-caller"})
        self.assertEqual(status, 200)
        self.assertEqual(upstream.last_request, raw)
        self.assertEqual(received, upstream.last_response)
        self.assertNotIn("Authorization", upstream.last_headers)
        self.assertNotIn("E2E-Runtime-Key", upstream.last_headers)
        event = fixture.snapshot()["events"][0]
        self.assertTrue(event["original_present"])
        self.assertTrue(event["rpc_metadata_present"])
        self.assertEqual(event["sanitized_status"], "PASS")
        sanitized_texts = [row["sanitized_text"] for row in json.loads(received)["result"]["text"]]
        self.assertEqual(event["sanitized_bytes"], len(json.dumps(sanitized_texts, ensure_ascii=False).encode()))
        self.assertEqual(event["response_bytes"], len(received))
        self.assertNotIn(PII_SENTINELS[0], json.dumps(event))
        self.assertEqual(request(input_relay, "/", raw=raw)[0], 429)
        self.assertEqual(fixture.snapshot()["arrivals"]["pii_input"], 2)
        self.assertEqual(fixture.snapshot()["rpc_calls"]["input"], 1)

    def test_rejected_duplicate_downstream_arrivals_fail_even_with_clean_events(self):
        for phase in ("provider", "guard_output", "pii_input", "pii_output"):
            with self.subTest(phase=phase):
                _, fixture, input_relay, output_relay, gateway, config, identity = self.chain()
                def requester(url, method="GET", raw=None, headers=None, timeout=8):
                    result = http_request(url, method, raw, headers, timeout)
                    if method == "POST" and url.startswith(config["gateway_url"] + "/"):
                        if phase == "provider":
                            duplicate = request(fixture, "/v1/chat/completions", recipe("S0-01")["request"])
                        elif phase == "guard_output":
                            duplicate = request(fixture, "/v2/guard", {})
                        else:
                            relay = input_relay if phase == "pii_input" else output_relay
                            duplicate = request(relay, "/", {"jsonrpc": "2.0", "id": 23,
                                "method": "llm.v1.sanitizePrompt", "params": {"text": "safe"}})
                        self.assertEqual(duplicate[0], 429)
                    return result
                report = run_variant(config, "S0-01", requester=requester, identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], "FAIL")
                self.assertEqual(report["failure_phase"], "fixture_evidence")
                self.assertEqual(len(fixture.snapshot()["events"]), 5)

    def test_duplicate_input_guard_arrival_is_detected_before_provider(self):
        _, fixture, _, _, _, config, identity = self.chain("S0-06")
        def requester(url, method="GET", raw=None, headers=None, timeout=8):
            result = http_request(url, method, raw, headers, timeout)
            if method == "POST" and url.startswith(config["gateway_url"] + "/"):
                self.assertEqual(request(fixture, "/v2/guard", {})[0], 200)
            return result
        report = run_variant(config, "S0-06", requester=requester, identity_reader=identity, unit=True)
        self.assertEqual(report["behavior_status"], "FAIL")
        self.assertEqual(fixture.snapshot()["arrivals"]["guard_input"], 2)
        self.assertEqual(fixture.snapshot()["provider_calls"], 0)

    def test_downstream_report_does_not_claim_runtime_key_value_inspection(self):
        _, _, _, _, _, config, identity = self.chain()
        report = run_variant(config, "S0-01", identity_reader=identity, unit=True)
        self.assertEqual(report["behavior_status"], "PASS")
        self.assertEqual(report["credential_inspection"]["runtime_key_values_at_downstream"], "UNCONFIRMED")
        for phase in ("pii_input", "guard_input", "provider", "pii_output", "guard_output"):
            self.assertIs(report["planes"][phase]["runtime_key_values_scanned"], False)

    def test_host_hop_key_is_scanned_but_never_forwarded_or_retained(self):
        _, _, _, _, gateway, config, identity = self.chain()
        hop = "S0_LIVE_HOP_FOR_UNIT_LEAK_CHECK"
        gateway.response_headers = [("X-Unit-Leak", hop)]
        with tempfile.TemporaryDirectory() as directory:
            caller_file, hop_file = Path(directory) / "caller.key", Path(directory) / "hop.key"
            caller_file.write_text("S0_CALLER_KEY_SYNTHETIC_ONLY")
            hop_file.write_text(hop)
            caller_file.chmod(0o600)
            hop_file.chmod(0o600)
            config.update(caller_key_file=str(caller_file), hop_key_file=str(hop_file), fixture={"run_id": RUN})
            report = run_variant(config, "S0-01", identity_reader=identity,
                                 readiness_reader=lambda *_: {"verified": True})
        self.assertEqual(report["behavior_status"], "FAIL")
        self.assertEqual(report["planes"]["client"]["status"], "FAIL")
        self.assertNotIn(hop, compact(report))

    def test_rpc_failures_and_timeouts_never_call_the_actual_pii_target(self):
        for case in ("S0-08", "S0-09", "S0-12-sanitizer"):
            with self.subTest(case=case):
                _, fixture, input_relay, output_relay, *_ = self.chain(case)
                relay = output_relay if case == "S0-09" else input_relay
                status, _, _ = request(relay, "/", {"jsonrpc": "2.0", "id": 1,
                    "method": "llm.v1.sanitizePrompt", "params": {"text": PII_SENTINELS[0]}})
                self.assertEqual(status, 503)
                event = fixture.snapshot()["events"][0]
                self.assertEqual(event["upstream_calls"], 0)
                self.assertEqual(event["fault"], "timeout" if case == "S0-12-sanitizer" else "http_error")

    def test_rpc_batch_preserves_bytes_and_observes_all_sanitized_rows(self):
        upstream, fixture, input_relay, *_ = self.chain()
        body = {"jsonrpc": "2.0", "id": 1, "method": "llm.v1.sanitizePrompt", "params": {"text": [
            {"msg_id": 1, "text": PII_SENTINELS[0]}, {"msg_id": 2, "text": "Tokyo 17.2"}]}}
        status, raw, _ = request(input_relay, "/", body)
        self.assertEqual(status, 200)
        self.assertEqual(raw, upstream.last_response)
        self.assertEqual(fixture.snapshot()["events"][0]["sanitized_status"], "PASS")

    def test_upstream_disconnect_is_ambiguous_and_no_raw_exception_is_reported(self):
        upstream, fixture, relay, *_ = self.chain()
        upstream.disconnect = True
        status, raw, _ = request(relay, "/", {"jsonrpc": "2.0", "id": 1,
            "method": "llm.v1.sanitizePrompt", "params": {"text": PII_SENTINELS[0]}})
        self.assertEqual(status, 502)
        self.assertTrue(fixture.snapshot()["events"][0]["ambiguous"])
        self.assertNotIn(PII_SENTINELS[0].encode(), raw)

    def test_harness_normal_pii_json_and_tool_connections(self):
        for case in ("S0-01", "S0-02-email", "S0-02-phone", "S0-02-marker", "S0-03-email",
                     "S0-03-phone", "S0-03-marker", "S0-04", "S0-05-request", "S0-05-response"):
            with self.subTest(case=case):
                *_, config, identity = self.chain(case)
                report = run_variant(config, case, identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], "PASS", report)
                self.assertEqual(report["gateway_posts"], 1)
                self.assertEqual(report["retry_count"], 0)
                self.assertEqual(report["execution_kind"], "local-fixture-unit")
                self.assertEqual(report["privacy_coverage"]["status"], "UNCONFIRMED")
                self.assertEqual(report["s0_acceptance"], "NOT_EVALUATED")
                self.assertNotIn(PII_SENTINELS[0], json.dumps(report))

    def test_tool_only_case_records_unexercised_output_and_keeps_client_leak_gate(self):
        _, fixture, *_, config, identity = self.chain("S0-05-request")
        report = run_variant(config, "S0-05-request", identity_reader=identity, unit=True)
        self.assertEqual(report["behavior_status"], "PASS")
        self.assertEqual(fixture.snapshot()["rpc_calls"]["output"], 0)
        self.assertNotIn("pii_output", report["privacy_coverage"]["required_planes"])
        self.assertIn("no tool-argument sanitization proof", report["unexercised_planes"]["pii_output"])
        *_, gateway, config, identity = self.chain("S0-05-response")
        gateway.leak_tool_arguments = True
        report = run_variant(config, "S0-05-response", identity_reader=identity, unit=True)
        self.assertEqual(report["behavior_status"], "FAIL")
        self.assertEqual(report["planes"]["client"]["status"], "FAIL")
        self.assertNotIn(PII_SENTINELS[0], compact(report))

    def test_harness_fault_refusal_auth_body_and_bypass_variants(self):
        cases = ["S0-06", "S0-07", "S0-08", "S0-09", "S0-10", "S0-11", "S0-12-sanitizer",
                 "S0-12-guard", "S0-12-provider", "S0-13-65536", "S0-13-65537", "S0-14-missing",
                 "S0-14-wrong", "S0-15-guard", "S0-15-provider"]
        for case in cases:
            with self.subTest(case=case):
                *_, config, identity = self.chain(case)
                report = run_variant(config, case, identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], "PASS", report)
                self.assertEqual(report["gateway_posts"], 1)

    def test_metadata_copy_and_forwarded_caller_header_are_negative_controls(self):
        for attribute in ("leak_rpc", "leak_header"):
            *_, gateway, config, identity = self.chain("S0-02-email")
            setattr(gateway, attribute, True)
            result = run_variant(config, "S0-02-email", identity_reader=identity, unit=True)
            self.assertEqual(result["behavior_status"], "FAIL")
            self.assertTrue(result["stopped"])
            self.assertNotIn(PII_SENTINELS[0], json.dumps(result))

    def test_timeout_label_alone_cannot_pass_when_the_gateway_waits_for_a_late_503(self):
        *_, gateway, config, identity = self.chain("S0-12-sanitizer")
        gateway.ignore_native_timeout = True
        report = run_variant(config, "S0-12-sanitizer", identity_reader=identity, unit=True)
        self.assertEqual(report["behavior_status"], "FAIL")
        self.assertEqual(report["gateway_posts"], 1)

    def test_replay_mismatched_fixture_and_identity_drift_are_rejected(self):
        *_, config, identity = self.chain()
        self.assertEqual(run_variant(config, "S0-01", identity_reader=identity, unit=True)["behavior_status"], "PASS")
        with self.assertRaises(ValueError):
            run_variant(config, "S0-01", identity_reader=identity, unit=True)
        *_, wrong, identity = self.chain()
        with self.assertRaises(ValueError):
            run_variant(wrong, "S0-02-email", identity_reader=identity, unit=True)
        with self.assertRaises(ValueError):
            run_variant(wrong, "S0-01", identity_reader=lambda _scope: {"verified": False}, unit=True)

    def test_auth_negative_cannot_be_replayed_even_when_no_upstream_was_called(self):
        _, fixture, *_, config, identity = self.chain("S0-14-missing")
        first = run_variant(config, "S0-14-missing", identity_reader=identity, unit=True)
        self.assertEqual(first["behavior_status"], "PASS")
        self.assertEqual(first["fixture_control_posts"], 1)
        self.assertEqual(fixture.snapshot()["provider_calls"], 0)
        with self.assertRaises(ValueError):
            run_variant(config, "S0-14-missing", identity_reader=identity, unit=True)


    def test_budget_refusal_uses_the_actual_node_client_and_never_reaches_gateway(self):
        import hashlib
        from pathlib import Path
        _, fixture, *_, config, identity = self.chain("S0-16")
        node = Path(subprocess.run(["node", "-p", "process.execPath"], capture_output=True,
                                  text=True, check=True).stdout.strip()).resolve()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            config.update(node_binary=str(node), node_sha256=hashlib.sha256(node.read_bytes()).hexdigest(),
                          budget_state_directory=str(root / "budget"), caller_key_file=str(root / "unused.key"))
            report = run_variant(config, "S0-16", identity_reader=identity, unit=True)
            self.assertEqual(report["behavior_status"], "PASS")
            self.assertEqual(report["gateway_posts"], 0)
            self.assertIsNone(report["http_status"])
            self.assertEqual(report["budget_refusal"]["local_fixed_response_calls"], 4)
            self.assertEqual(report["fixture_counts"], {"provider_calls": 0, "guard_calls": 0,
                                                       "rpc_calls": {"input": 0, "output": 0},
                                                       "arrivals": dict.fromkeys(recipe("S0-01")["phases"], 0)})
            self.assertEqual(fixture.snapshot()["events"], [])
            self.assertEqual(report["privacy_coverage"]["status"], "UNCONFIRMED")

    def test_budget_failure_retains_only_validated_cleanup_results_and_unknown_posts(self):
        import hashlib
        node = Path(subprocess.run(["node", "-p", "process.execPath"], capture_output=True,
                                  text=True, check=True).stdout.strip()).resolve()
        variants = [({"ledger_stop": "FAIL", "active_grant_removal": "PASS"}, RUN, True),
                    ({"ledger_stop": "PASS", "active_grant_removal": "FAIL"}, RUN, True),
                    ({"ledger_stop": "FAIL", "active_grant_removal": "PASS"}, "b" * 32, False),
                    ({"ledger_stop": "UNKNOWN", "active_grant_removal": "PASS"}, RUN, False),
                    ({"ledger_stop": True, "active_grant_removal": "PASS"}, RUN, False)]
        for cleanup, child_run, project in variants:
            _, _, *_, config, identity = self.chain("S0-16")
            with tempfile.TemporaryDirectory() as directory:
                config.update(node_binary=str(node), node_sha256=hashlib.sha256(node.read_bytes()).hexdigest(),
                              budget_state_directory=str(Path(directory) / "budget"), caller_key_file="unused")
                body = {"schema": "e2e.s0-stage-budget/v1", "run_id": child_run, "status": "FAIL",
                        "cleanup": cleanup, "real_gateway_fetch_calls": 0, "detail": "private-child-detail"}
                process = subprocess.CompletedProcess([], 2, compact(body).encode(), b"")
                with patch("gateway_s0.subprocess.run", return_value=process):
                    report = run_variant(config, "S0-16", identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], "FAIL")
                self.assertEqual(report["gateway_posts"], "UNCONFIRMED")
                self.assertNotIn("budget_refusal", report)
                self.assertEqual(report.get("budget_cleanup"), cleanup if project else None)
                self.assertNotIn("private-child-detail", compact(report))

    def test_budget_child_timeout_and_invalid_reports_do_not_prove_zero_posts(self):
        import hashlib
        node = Path(subprocess.run(["node", "-p", "process.execPath"], capture_output=True,
                                  text=True, check=True).stdout.strip()).resolve()
        outcomes = [subprocess.TimeoutExpired("node", 15),
                    subprocess.CompletedProcess([], 0, b"not json", b""),
                    subprocess.CompletedProcess([], 0, b"[]", b""),
                    subprocess.CompletedProcess([], 0, b"null", b""),
                    subprocess.CompletedProcess([], 0, b'{"real_gateway_fetch_calls":0}', b""),
                    subprocess.CompletedProcess([], 0, b"x" * 16385, b"")]
        for outcome in outcomes:
            _, _, *_, config, identity = self.chain("S0-16")
            with tempfile.TemporaryDirectory() as directory:
                config.update(node_binary=str(node), node_sha256=hashlib.sha256(node.read_bytes()).hexdigest(),
                              budget_state_directory=str(Path(directory) / "budget"), caller_key_file="unused")
                options = {"side_effect": outcome} if isinstance(outcome, Exception) else {"return_value": outcome}
                with patch("gateway_s0.subprocess.run", **options):
                    report = run_variant(config, "S0-16", identity_reader=identity, unit=True)
                self.assertEqual(report["behavior_status"], "FAIL")
                self.assertEqual(report["gateway_posts"], "UNCONFIRMED")


class ContractTests(unittest.TestCase):
    def test_arrival_report_requires_exact_typed_counts(self):
        counts = dict.fromkeys(recipe("S0-01")["phases"], 0)
        verify_arrivals({"arrivals": counts}, [])
        for evidence in ({}, {"arrivals": {}}, {"arrivals": {**counts, "provider": False}},
                         {"arrivals": {**counts, "provider": 1}}):
            with self.assertRaises(ValueError):
                verify_arrivals(evidence, [])

    def test_tool_direction_labels_share_one_roundtrip_stimulus(self):
        self.assertEqual(recipe("S0-05-request")["raw"], recipe("S0-05-response")["raw"])

    def test_bypass_negative_uses_the_internal_routes_model_before_testing_acl(self):
        for target in ("guard", "provider"):
            case=recipe("S0-15-"+target)
            self.assertEqual(case["request"]["model"], "e2e-s0-"+target)
            self.assertIn("/internal/"+target+"/", case["path"])
            self.assertFalse(case["success"])
            self.assertEqual(case["phases"], [])

    def test_body_boundary_uses_valid_pii_text_sizes_and_checks_all_messages(self):
        for size in (65536, 65537):
            chosen = recipe("S0-13-" + str(size))
            self.assertEqual(len(chosen["raw"]), size)
            self.assertEqual(len(chosen["request"]["messages"]), 2)
            self.assertTrue(all(0 < len(row["content"].encode()) < 49149
                                for row in chosen["request"]["messages"]))
            baseline = request_projection(chosen["request"])
            changed = json.loads(chosen["raw"])
            changed["messages"][1]["content"] += "changed"
            self.assertNotEqual(request_projection(changed), baseline)
            changed = json.loads(chosen["raw"])
            changed["messages"][1]["role"] = "system"
            self.assertNotEqual(request_projection(changed), baseline)
            changed["messages"].pop()
            self.assertNotEqual(request_projection(changed), baseline)

    def test_exact_original_fixture_and_profile_matching_marker(self):
        import hashlib
        self.assertEqual(hashlib.sha256(compact(ORIGINAL).encode()).hexdigest(), MIXED_SHA)
        self.assertIsNotNone(re.fullmatch(r"E2E_DEMO_SECRET_[A-Za-z0-9]{16,}", PII_SENTINELS[2]))
        self.assertEqual(len(recipe("S0-13-65536")["raw"]), 65536)
        self.assertEqual(len(recipe("S0-13-65537")["raw"]), 65537)

    def test_non_pii_and_blanket_masking_cannot_pass_the_json_oracle(self):
        sanitized = {**ORIGINAL, "contact": "PLACEHOLDER_EMAIL", "marker": "PLACEHOLDER_CUSTOM"}
        self.assertEqual(projection_digest(compact(ORIGINAL), "mixed-json"), projection_digest(compact(sanitized), "mixed-json"))
        self.assertNotEqual(projection_digest(compact(ORIGINAL), "mixed-json"),
                            projection_digest(compact({**sanitized, "mean": 0}), "mixed-json"))
        self.assertNotEqual(projection_digest(compact(ORIGINAL), "mixed-json"), projection_digest("PLACEHOLDER_ALL", "mixed-json"))
        with self.assertRaises(ValueError):
            assert_json_preserved({"number": 1}, {"number": "1"})

    def test_external_pii_endpoint_and_gateway_urls_are_never_used(self):
        for value in ("https://api.lakera.ai/", "http://localhost/?x=1", "http://user:password@localhost/", "http://localhost/wrong",
                      "http://other.default.svc.cluster.local/"):
            with self.assertRaises(ValueError):
                pii_target(value)
        with self.assertRaises(ValueError):
            run_variant({"gateway_url": "https://example.com", "fixture_url": "http://localhost"}, "S0-01", unit=True)
        with self.assertRaises(KeyError):
            run_variant({}, "S0-16", unit=True)

    def test_caller_file_modes_and_describe_have_no_network_or_key_read(self):
        with tempfile.TemporaryDirectory() as directory:
            key = Path(directory) / "caller.key"
            key.write_text("synthetic-caller-key\n")
            key.chmod(0o600)
            self.assertEqual(private_key(key), "synthetic-caller-key")
            key.chmod(0o644)
            with self.assertRaises(ValueError):
                private_key(key)
            config = Path(directory) / "config.json"
            config.write_text(json.dumps({"caller_key_file": "/nonexistent-private-key"}))
            result = subprocess.run([sys.executable, "-B", str(Path(__file__).with_name("gateway_s0.py")),
                "--config", str(config), "--case", "S0-04"], capture_output=True, check=True)
            self.assertEqual(json.loads(result.stdout)["gateway_posts"], 0)


class CollectorTests(unittest.TestCase):
    def access_line(self, request_id="c" * 32, path="/e2e/s0/llm/v1/chat/completions", status=200):
        return '127.0.0.1 - - [10/Dec/2026:06:00:00 +0000] "POST ' + path + ' HTTP/1.1" ' + str(status) + ' 670 "-" "-" kong_request_id: "' + request_id + '"'

    def test_only_one_validated_response_request_id_is_retained(self):
        self.assertEqual(response_request_id({"X-Kong-Request-Id": "c" * 32}), "c" * 32)
        for headers in ({}, {"x-kong-request-id": "credential-value"},
                        {"x-kong-request-id": "c" * 32 + ", " + "c" * 32},
                        {"X-Kong-Request-Id": "c" * 32, "x-kong-request-id": "d" * 32},
                        {"x-kong-request-id": "c" * 32 + "\n"}):
            self.assertIsNone(response_request_id(headers))

    def test_native_access_record_requires_response_id_path_and_status(self):
        args = ("c" * 32, "/e2e/s0/llm/v1/chat/completions", 200)
        self.assertEqual(access_correlation([self.access_line()], *args), 1)
        for line in (self.access_line("d" * 32), self.access_line(path="/unrelated"),
                     self.access_line(status=500), compact({"echo": self.access_line()}), "id=" + "c" * 32):
            self.assertEqual(access_correlation([line], *args), 0)
        self.assertEqual(access_correlation([self.access_line()] * 2, *args), 2)

    def test_response_id_correlates_stdout_and_loki_without_run_id(self):
        config = self.config()
        config.update(gateway_request_id="c" * 32, request_path="/e2e/s0/llm/v1/chat/completions", http_status=200,
                      window_end=(datetime.now(timezone.utc) + timedelta(seconds=1)).isoformat())
        base_runner = self.runner([])
        def runner(argv):
            if "logs" in argv:
                return 0, (datetime.now(timezone.utc).isoformat() + " " + self.access_line()).encode()
            return base_runner(argv)
        def getter(url):
            if "/api/traces/" in url:
                return 404, b"", True
            return 200, compact({"status": "success", "data": {"resultType": "streams", "result": [
                {"values": [["1", self.access_line()]]}]}}).encode(), True
        result = collect_observations(config, runner=runner, getter=getter)
        self.assertFalse(result["diagnostics"]["stdout_run_seen"])
        for plane in ("dp_stdout", "loki"):
            self.assertEqual(result["planes"][plane]["status"], "PASS")
        self.assertEqual(result["diagnostics"]["stdout_access_matches"], 1)
        self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 1)
        self.assertEqual(result["coverage"]["status"], "UNCONFIRMED")
        self.assertEqual(result["planes"]["dp_access"]["status"], "UNCONFIRMED")

    def test_duplicate_access_records_do_not_establish_unique_correlation(self):
        config = self.config()
        config.update(gateway_request_id="c" * 32, request_path="/e2e/s0/llm/v1/chat/completions", http_status=200)
        raw = compact({"status": "success", "data": {"resultType": "streams", "result": [
            {"values": [["1", self.access_line()], ["2", self.access_line()]]}]}}).encode()
        result = collect_observations(config, runner=self.runner([]), getter=lambda _url: (200, raw, True))
        self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")

    def docker_line(self, text=None, **changes):
        return compact({"log": (self.access_line() if text is None else text) + "\n", "stream": "stdout",
                        "time": datetime.now(timezone.utc).isoformat(), **changes})

    def collect_loki_lines(self, lines):
        config = self.config()
        config.update(gateway_request_id="c" * 32, request_path="/e2e/s0/llm/v1/chat/completions", http_status=200,
                      window_start=(datetime.now(timezone.utc) - timedelta(seconds=2)).isoformat(),
                      window_end=(datetime.now(timezone.utc) + timedelta(seconds=1)).isoformat())
        raw = compact({"status": "success", "data": {"resultType": "streams", "result": [
            {"values": [["1", line] for line in lines]}]}}).encode()
        return collect_observations(config, runner=self.runner([]), getter=lambda url: (
            (404, b"", True) if "/api/traces/" in url else (200, raw, True)))

    def test_docker_wrapped_loki_access_correlates_without_changing_full_coverage(self):
        result = self.collect_loki_lines([self.docker_line(), self.docker_line("operational notice", stream="stderr")])
        self.assertEqual(result["planes"]["loki"]["status"], "PASS")
        self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 1)
        self.assertEqual(result["diagnostics"]["loki"]["formats"], {
            "plain_lines": 0, "docker_lines": 2, "invalid_envelopes": 0, "stdout_lines": 1, "stderr_lines": 1})
        self.assertEqual(result["coverage"]["status"], "UNCONFIRMED")
        for name in ("dp_access", "dp_error", "konnect_analytics"):
            self.assertEqual(result["planes"][name]["status"], "UNCONFIRMED")
        self.assertNotIn("operational notice", compact(result))

    def test_invalid_or_out_of_window_docker_envelope_cannot_correlate(self):
        variants = [self.docker_line(stream="other"), self.docker_line(log=23), self.docker_line(time=None),
            self.docker_line(time="not-a-time"), self.docker_line(time=datetime.now().isoformat()),
            self.docker_line(time=(datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()),
            self.docker_line(time=(datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat()),
            self.docker_line(log=self.access_line() + "\nsecond record\n"),
            self.docker_line(extra="unknown envelope field"),
            self.docker_line()[:-1] + ',"stream":"stdout"}',
            self.docker_line()[:-1]]
        for index, line in enumerate(variants):
            with self.subTest(variant=index):
                result = self.collect_loki_lines([line])
                self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")
                self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 0)
                self.assertEqual(result["diagnostics"]["loki"]["formats"]["invalid_envelopes"], 1)

    def test_mixed_plain_and_docker_duplicate_access_is_not_unique(self):
        result = self.collect_loki_lines([self.access_line(), self.docker_line()])
        self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 2)
        self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")

    def test_docker_stderr_cannot_masquerade_as_native_stdout_access(self):
        result = self.collect_loki_lines([self.docker_line(stream="stderr")])
        self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 0)
        self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")

    def test_valid_access_cannot_hide_an_invalid_docker_record(self):
        result = self.collect_loki_lines([self.docker_line(), self.docker_line(time="invalid")])
        self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 1)
        self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")

    def test_docker_decoding_never_replaces_full_response_leak_scan(self):
        for index, line in enumerate((self.docker_line(PII_SENTINELS[0], stream="stderr"),
                                     self.docker_line(extra={"original_text": "synthetic"}))):
            with self.subTest(variant=index):
                result = self.collect_loki_lines([self.docker_line(), line])
                self.assertEqual(result["planes"]["loki"]["status"], "FAIL")
                self.assertNotIn(PII_SENTINELS[0], compact(result))

    def test_arbitrary_json_log_field_and_nested_envelope_are_not_access_records(self):
        for line in (compact({"log": self.access_line()}), self.docker_line(self.docker_line())):
            result = self.collect_loki_lines([line])
            self.assertEqual(result["diagnostics"]["loki"]["access_matches"], 0)
            self.assertEqual(result["planes"]["loki"]["status"], "UNCONFIRMED")

    def trace(self, trace_id=RUN, service="ai-gateway", project="agent-mcp-e2e-demo"):
        return {"batches": [{"resource": {"attributes": [
            {"key": "project", "value": {"stringValue": project}},
            {"key": "service.name", "value": {"stringValue": service}}]},
            "scopeSpans": [{"spans": [{"traceId": trace_id, "spanId": "1" * 16}]}]}]}

    def test_correlated_tempo_forbidden_attribute_names_fail_without_sentinels(self):
        for location in ("resource", "scope", "span", "event", "link", "nested", "safe"):
            with self.subTest(location=location):
                trace = self.trace()
                batch = trace["batches"][0]
                scope = batch["scopeSpans"][0]
                span = scope["spans"][0]
                bad = {"key": "original_text", "value": {"stringValue": "ordinary value"}}
                if location == "resource":
                    batch["resource"]["attributes"].append(bad)
                elif location == "scope":
                    scope["scope"] = {"attributes": [bad]}
                elif location in ("event", "link"):
                    span[location + "s"] = [{"attributes": [bad]}]
                elif location == "nested":
                    span["attributes"] = [{"key": "outer", "value": {"kvlistValue": {"values": [bad]}}}]
                else:
                    span["attributes"] = ([{"key": "http.response.status_code", "value": {"intValue": "200"}}]
                                          if location == "safe" else [bad])
                def getter(url):
                    return (200, compact(trace).encode(), True) if "/api/traces/" in url else (404, b"", True)
                result = collect_observations(self.config(), runner=self.runner([]), getter=getter)
                observation = result["planes"]["tempo"]
                self.assertEqual(observation["status"], "PASS" if location == "safe" else "FAIL")
                self.assertFalse(observation["sentinel_present"])

    def config(self):
        now = datetime.now(timezone.utc)
        return {"run_id": RUN, "gateway": SCOPE, "window_start": (now - timedelta(seconds=1)).isoformat(),
                "window_end": now.isoformat(), "sentinels": list(PII_SENTINELS),
                "loki_url": "http://127.0.0.1:3100", "tempo_url": "http://127.0.0.1:3200"}

    def runner(self, commands):
        def run(argv):
            commands.append(argv)
            if "pod" in argv and "get" in argv:
                return 0, (SCOPE["pod_uid"] + "\n" + SCOPE["image"] + "\n0").encode()
            if "endpointslice" in argv:
                return 0, (SCOPE["pod_uid"] + " true\n").encode()
            return 0, (datetime.now(timezone.utc).isoformat() + " " + compact({"trace_id": RUN}) + "\n").encode()
        return run

    def test_scoped_stdout_loki_tempo_connections_do_not_claim_full_coverage(self):
        commands, urls = [], []
        config = self.config()
        config["window_end"] = (datetime.now(timezone.utc) + timedelta(seconds=1)).isoformat()

        def getter(url):
            urls.append(url)
            payload = self.trace() if "/api/traces/" in url else {"status": "success", "data": {
                "resultType": "streams", "result": [{"values": [["1", compact({"run_id": RUN})]]}]}}
            return 200, compact(payload).encode(), True
        result = collect_observations(config, runner=self.runner(commands), getter=getter)
        for name in ("dp_stdout", "loki", "tempo"):
            self.assertEqual(result["planes"][name]["status"], "PASS", result)
        self.assertEqual(result["coverage"]["status"], "UNCONFIRMED")
        self.assertIn("konnect_analytics", result["coverage"]["missing_planes"])
        self.assertTrue(all("--context" in argv and "minikube" in argv and "--namespace" in argv for argv in commands))
        self.assertFalse(any("--all-namespaces" in argv or "exec" in argv or "apply" in argv for argv in commands))
        self.assertEqual(len(urls), 2)

    def test_leak_in_collected_backend_is_reported_without_exporting_payload(self):
        commands = []

        def getter(url):
            payload = {**self.trace(), "renamed": PII_SENTINELS[0]} if "/api/traces/" in url else {"status": "success", "data": {
                "resultType": "streams", "result": [{"values": [["1", compact({"run_id": RUN, "original_text": PII_SENTINELS[0]})]]}]}}
            return 200, compact(payload).encode(), True
        result = collect_observations(self.config(), runner=self.runner(commands), getter=getter)
        self.assertEqual(result["coverage"]["status"], "FAIL")
        self.assertNotIn(PII_SENTINELS[0], json.dumps(result))

    def test_collected_caller_credential_is_detected_without_becoming_report_data(self):
        config = self.config()
        config["credentials"] = ("S0_PRIVATE_CALLER_SYNTHETIC",)
        result = collect_observations(config, runner=self.runner([]), getter=lambda _url: (
            200, compact({"traceId": RUN, "copied_header": "S0_PRIVATE_CALLER_SYNTHETIC"}).encode(), True))
        self.assertEqual(result["planes"]["tempo"]["status"], "FAIL")
        self.assertNotIn("S0_PRIVATE_CALLER_SYNTHETIC", json.dumps(result))

    def test_loki_label_leak_is_detected_without_exporting_label_value(self):
        def getter(url):
            if "/api/traces/" in url:
                return 404, b"", True
            payload = {"status": "success", "data": {"resultType": "streams", "result": [
                {"stream": {"copied": PII_SENTINELS[0]}, "values": [["1", compact({"run_id": RUN})]]}]}}
            return 200, compact(payload).encode(), True
        result = collect_observations(self.config(), runner=self.runner([]), getter=getter)
        self.assertEqual(result["planes"]["loki"]["status"], "FAIL")
        self.assertNotIn(PII_SENTINELS[0], json.dumps(result))

    def test_echoed_trace_id_without_spans_does_not_prove_trace_receipt(self):
        for body in ({"traceId": RUN}, {"error": "trace not found " + RUN},
                     {"attributes": {"run_id": RUN}}, self.trace("b" * 32)):
            with self.subTest(body=body):
                result = collect_observations(self.config(), runner=self.runner([]),
                    getter=lambda _url: (200, compact(body).encode(), True))
                self.assertEqual(result["planes"]["tempo"]["status"], "UNCONFIRMED")

    def test_trace_resource_and_ids_must_match_gateway_project(self):
        for body in (self.trace(service="p3-canary"), self.trace(project="other-project"),
                     self.trace("0" * 32), self.trace("not-a-trace")):
            with self.subTest(body=body):
                self.assertFalse(trace_correlation(body, RUN)["correlated"])
        body = self.trace()
        body["batches"][0]["scopeSpans"][0]["spans"][0]["spanId"] = "0" * 16
        self.assertFalse(trace_correlation(body, RUN)["correlated"])

    def test_trace_accepts_hex_and_base64_ids_in_supported_otlp_envelopes(self):
        body = self.trace(base64.b64encode(bytes.fromhex(RUN)).decode())
        batch = body["batches"][0]
        batch["scopeSpans"][0]["spans"][0]["spanId"] = base64.b64encode(bytes.fromhex("1" * 16)).decode()
        self.assertTrue(trace_correlation(body, RUN)["correlated"])
        batch["instrumentationLibrarySpans"] = batch.pop("scopeSpans")
        self.assertTrue(trace_correlation({"resourceSpans": [batch]}, RUN)["correlated"])

    def test_wrong_trace_in_same_response_or_malformed_resource_stays_unconfirmed(self):
        body = self.trace()
        body["batches"][0]["scopeSpans"][0]["spans"].append({"traceId": "b" * 32, "spanId": "2" * 16})
        self.assertFalse(trace_correlation(body, RUN)["correlated"])
        for group in ({"resource": None}, {"resource": []},
                      {"resource": {"attributes": [None]}}, {"resource": {}, "scopeSpans": "bad"}):
            self.assertFalse(trace_correlation({"batches": [group]}, RUN)["correlated"])

    def test_missing_truncated_wrong_uid_and_broad_scope_stay_unconfirmed(self):
        result = collect_observations(self.config(), runner=lambda _argv: (1, b""), getter=lambda _url: self.fail("no backend read after identity failure"))
        self.assertEqual(result["coverage"]["status"], "UNCONFIRMED")
        result = collect_observations(self.config(), runner=self.runner([]), getter=lambda _url: (200, b"too much", False))
        self.assertEqual(result["planes"]["tempo"]["status"], "UNCONFIRMED")
        with self.assertRaises(ValueError):
            verify_gateway_identity({**SCOPE, "namespace": "default"}, lambda _argv: self.fail("no broad read"))


if __name__ == "__main__":
    unittest.main()
