import contextlib
import http.client
import io
import json
import threading
import unittest

from s0_fixtures import FixtureServer, PII_SENTINELS, CREDENTIAL_SENTINELS
from s0_observer import MAX_BYTES, inspect_payload, summarize_coverage


class ObserverTests(unittest.TestCase):
    def test_otlp_attribute_names_and_nested_values_without_markers(self):
        for name in ("original_text", "analyzer_results", "pii.original_text"):
            payload = {"attributes": [{"key": "outer", "value": {"kvlistValue": {"values": [
                {"key": name, "value": {"stringValue": "ordinary value"}}]}}}]}
            scan = inspect_payload(json.dumps(payload).encode())
            self.assertEqual(scan["status"], "FAIL")
            self.assertTrue(scan["metadata_present"])
            self.assertFalse(scan["sentinel_present"])
        safe = {"attributes": [{"key": "http.response.status_code", "value": {"intValue": "200"}},
                               {"key": "note", "value": {"stringValue": "original_text"}}]}
        self.assertEqual(inspect_payload(json.dumps(safe).encode())["status"], "PASS")

    def test_detects_literals_escaped_and_nested_json_without_echoing_them(self):
        marker = PII_SENTINELS[0]
        escaped = "".join("\\u%04x" % ord(char) for char in marker)
        samples = [marker.encode(), json.dumps({"renamed": marker}).encode(),
                   ('{"renamed":"' + escaped + '"}').encode(),
                   json.dumps({"tool": json.dumps({"renamed": marker})}).encode(),
                   ('prefix {"value":"' + escaped + '"}\n').encode()]
        for sample in samples:
            with self.subTest(sample_hash=inspect_payload(sample)["sha256"]):
                result = inspect_payload(sample, PII_SENTINELS)
                self.assertEqual(result["status"], "FAIL")
                self.assertTrue(result["sentinel_present"])
                self.assertNotIn(marker, json.dumps(result))

    def test_metadata_and_credential_positive_controls(self):
        for sample in [b'{"original_text":"hidden"}', b'{"analyzer_results":[]}',
                       b'{"origina\\u006c_text":"hidden"}']:
            result = inspect_payload(sample)
            self.assertEqual(result["status"], "FAIL")
            self.assertTrue(result["metadata_present"])
        result = inspect_payload(b'{"any_header":"synthetic-caller-key"}', credentials=("synthetic-caller-key",))
        self.assertTrue(result["credential_present"])
        self.assertNotIn("synthetic-caller-key", json.dumps(result))

    def test_sanitized_negative_control_and_incomplete_observations(self):
        safe = json.dumps({"city": "Tokyo", "value": 17.2, "email": "[EMAIL_ADDRESS]"}).encode()
        self.assertEqual(inspect_payload(safe, PII_SENTINELS)["status"], "PASS")
        for payload in (b"", b"\xff", b"x" * (MAX_BYTES + 1)):
            self.assertEqual(inspect_payload(payload, PII_SENTINELS)["status"], "UNCONFIRMED")
        self.assertEqual(inspect_payload(safe, complete=False)["status"], "UNCONFIRMED")
        self.assertEqual(inspect_payload(b'prefix "\\q"')["status"], "UNCONFIRMED")
        with self.assertRaises(ValueError):
            inspect_payload(safe, sentinels="not-a-sequence")

    def test_missing_sink_is_unconfirmed_and_leak_takes_precedence(self):
        safe = inspect_payload(b'{"safe":true}')
        leaked = inspect_payload(PII_SENTINELS[0].encode(), PII_SENTINELS)
        self.assertEqual(summarize_coverage(["provider", "trace"], {"provider": safe})["status"], "UNCONFIRMED")
        self.assertEqual(summarize_coverage(["provider", "trace"], {"provider": leaked})["status"], "FAIL")
        self.assertEqual(summarize_coverage(["provider", "trace"], {"provider": safe, "trace": safe})["status"], "PASS")
        with self.assertRaises(ValueError):
            summarize_coverage([], {})


class FixtureTests(unittest.TestCase):
    def start(self, scenario="normal", **kwargs):
        server = FixtureServer("127.0.0.1", 0, "a" * 32, scenario, **kwargs)
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()

        def stop():
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)
            self.assertFalse(thread.is_alive())
        self.addCleanup(stop)
        return server

    def request(self, server, path, payload=None, *, raw=None, method="POST", headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=2)
        try:
            data = raw if raw is not None else json.dumps(payload if payload is not None else {"messages": []}).encode()
            connection.request(method, path, body=data if method == "POST" else None,
                               headers={"Content-Type": "application/json", **(headers or {})})
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def provider(self, server):
        return self.request(server, "/v1/chat/completions", {"model": "e2e-chat", "messages": [], "stream": False})

    def test_fixed_normal_flow_and_bounded_hops(self):
        server = self.start()
        self.assertEqual(self.request(server, "/v2/guard")[1]["flagged"], False)
        status, completion = self.provider(server)
        self.assertEqual(status, 200)
        value = json.loads(completion["choices"][0]["message"]["content"])
        self.assertEqual(value, {"city": "Tokyo", "mean": 17.2, "count": 120, "business_id": "synthetic-001"})
        self.assertEqual(self.request(server, "/v2/guard")[0], 200)
        evidence = self.request(server, "/fixture/evidence", method="GET")[1]
        self.assertEqual([event["phase"] for event in evidence["events"]], ["guard_input", "provider", "guard_output"])
        self.assertEqual(evidence["provider_calls"], 1)
        self.assertEqual(self.provider(server)[0], 429)
        self.assertEqual(self.request(server, "/v2/guard")[0], 429)
        evidence = server.snapshot()
        self.assertEqual(evidence["arrivals"], {"provider": 2, "guard_input": 1, "guard_output": 2,
                                               "pii_input": 0, "pii_output": 0})
        self.assertEqual(evidence["provider_calls"], 1)
        self.assertEqual(evidence["guard_calls"], 2)
        self.assertEqual(len(evidence["events"]), 3)

    def test_deterministic_input_and_output_guard_failures(self):
        for phase in ("input", "output"):
            for failure in ("refusal", "error"):
                with self.subTest(phase=phase, failure=failure):
                    server = self.start("guard_" + phase + "_" + failure)
                    if phase == "output":
                        self.request(server, "/v2/guard")
                        self.provider(server)
                    status, result = self.request(server, "/v2/guard")
                    self.assertEqual(status, 503 if failure == "error" else 200)
                    if failure == "refusal":
                        self.assertTrue(result["flagged"])
                    self.assertEqual(server.snapshot()["provider_calls"], 0 if phase == "input" else 1)

    def test_provider_error_tool_json_and_intentional_output_pii(self):
        self.assertEqual(self.provider(self.start("provider_error"))[0], 503)
        _, response = self.provider(self.start("provider_tool"))
        arguments = response["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"]
        self.assertEqual(json.loads(arguments)["mean"], 17.2)
        _, response = self.provider(self.start("provider_output_pii"))
        # This is the intentional pre-output-sanitizer source, not a downstream PASS.
        self.assertEqual(inspect_payload(json.dumps(response).encode(), PII_SENTINELS)["status"], "FAIL")

    def test_inbound_leak_evidence_contains_only_verdicts_and_no_raw_text(self):
        server = self.start()
        output = io.StringIO()
        with contextlib.redirect_stderr(output):
            self.request(server, "/v2/guard", {"renamed": PII_SENTINELS[0], "original_text": "synthetic"})
        evidence = server.snapshot()
        self.assertTrue(evidence["events"][0]["sentinel_present"])
        self.assertTrue(evidence["events"][0]["metadata_present"])
        self.assertNotIn(PII_SENTINELS[0], json.dumps(evidence))
        self.assertEqual(output.getvalue(), "")

    def test_header_credential_detection_never_exports_the_header(self):
        server = self.start()
        self.request(server, "/v2/guard", headers={"Authorization": CREDENTIAL_SENTINELS[0]})
        evidence = server.snapshot()
        self.assertTrue(evidence["events"][0]["header_observation"]["credential_present"])
        self.assertNotIn(CREDENTIAL_SENTINELS[0], json.dumps(evidence))

    def test_invalid_body_limits_no_reset_and_no_sanitizer_endpoint(self):
        server = self.start()
        self.assertEqual(self.request(server, "/v2/guard", raw=b"invalid")[0], 400)
        self.assertEqual(self.request(server, "/v2/guard", raw=b"x" * 65537)[0], 413)
        self.assertEqual(self.request(server, "/fixture/reset")[0], 404)
        self.assertEqual(self.request(server, "/llm/v1/sanitizePrompt")[0], 404)
        self.assertEqual(server.snapshot()["provider_calls"], 0)

    def test_malformed_and_expired_arrivals_are_counted_without_processing(self):
        for expired in (False, True):
            server = self.start()
            if expired:
                server.deadline = 0
            self.request(server, "/v1/chat/completions", raw=b"invalid")
            self.assertEqual(server.snapshot()["arrivals"]["provider"], 1)
            self.assertEqual(server.snapshot()["provider_calls"], 0)
            self.assertEqual(server.snapshot()["events"], [])

    def test_run_exhaustion_and_expired_deadline_never_reset(self):
        server = self.start()
        for _ in range(16):
            self.request(server, "/unknown")
        self.assertEqual(self.provider(server)[0], 429)
        server = self.start()
        server.deadline = 0
        self.assertEqual(self.provider(server)[0], 429)
        self.assertEqual(server.snapshot()["provider_calls"], 0)

    def test_configuration_is_fixed_before_start(self):
        for run_id, scenario in [("bad", "normal"), ("a" * 32, "arbitrary")]:
            with self.assertRaises(ValueError):
                FixtureServer("127.0.0.1", 0, run_id, scenario)
        with self.assertRaises(ValueError):
            FixtureServer("example.com", 0, "a" * 32, "normal")


if __name__ == "__main__":
    unittest.main()
