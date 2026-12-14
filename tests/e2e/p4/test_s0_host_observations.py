"""Host-reader fixtures only; never contact Kubernetes, Konnect or a Provider."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from s0_fixtures import PII_SENTINELS
from s0_collect_observations import REQUIRED_PLANES
from s0_host_observations import GATEWAY_ID, collect_host_observations, main, merge_host_observations

UID = "12345678-1234-1234-1234-123456789abc"
NODE_ID = "23456789-2345-2345-2345-23456789abcd"
CONTAINER_ID = "a" * 64
KEY = "S0_PRIVATE_CALLER_FOR_UNIT_ONLY"
HOP = "S0_PRIVATE_HOP_FOR_UNIT_ONLY"
TOKEN = "S0_PRIVATE_MANAGEMENT_FOR_UNIT_ONLY"


class HostObservationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        caller = root / "caller.key"
        caller.write_text(KEY)
        caller.chmod(0o600)
        hop = root / "hop.key"
        hop.write_text(HOP)
        hop.chmod(0o600)
        cli = root / "kongctl"
        cli.write_text("synthetic non-executed CLI fixture")
        cli.chmod(0o700)
        now = datetime.now(timezone.utc)
        self.start, self.end = now - timedelta(seconds=10), now - timedelta(seconds=1)
        scope = {"context": "minikube", "namespace": "agent-mcp-e2e-demo", "pod": "e2e-ai-gateway-abc-def",
                 "pod_uid": UID, "container": "ai-gateway", "image": "kong/ai-gateway@sha256:" + "b" * 64}
        self.config = {"run_id": "a" * 32, "gateway": scope, "window_start": self.start.isoformat(),
            "window_end": self.end.isoformat(), "caller_key_file": str(caller), "hop_key_file": str(hop), "gateway_request_id": "c" * 32,
            "request_path": "/e2e/s0/llm/v1/chat/completions", "http_status": 200,
            "node_reader": {"namespace": "observability", "pod": "loki-promtail-abc", "container": "promtail",
                "pod_uid": UID, "daemonset_uid": UID, "image": "grafana/promtail:3.5.1"},
            "analytics": {"gateway_id": GATEWAY_ID, "node_id": NODE_ID, "config_version": "test-config-1",
                "cli_path": str(cli), "cli_sha256": hashlib.sha256(cli.read_bytes()).hexdigest()}}
        self.gateway = {"metadata": {"uid": UID, "creationTimestamp": (self.start - timedelta(seconds=10)).isoformat()},
            "spec": {"nodeName": "minikube", "containers": [{"name": "ai-gateway", "image": scope["image"],
                "env": [{"name": "KONG_PROXY_ACCESS_LOG", "value": "/dev/stdout"},
                        {"name": "KONG_PROXY_ERROR_LOG", "value": "/dev/stderr"}]}]},
            "status": {"containerStatuses": [{"name": "ai-gateway", "restartCount": 0,
                                               "containerID": "docker://" + CONTAINER_ID}]}}
        self.reader = {"metadata": {"uid": UID, "ownerReferences": [{"controller": True, "kind": "DaemonSet", "uid": UID}]},
            "spec": {"nodeName": "minikube", "containers": [{"name": "promtail", "image": "grafana/promtail:3.5.1",
                "volumeMounts": [{"name": "containers", "mountPath": "/var/lib/docker/containers", "readOnly": True}]}],
                "volumes": [{"name": "containers", "hostPath": {"path": "/var/lib/docker/containers"}}]},
            "status": {"conditions": [{"type": "Ready", "status": "True"}], "containerStatuses": [{"restartCount": 0}]}}
        self.lines = [self.log(self.access_line(), "stdout"), self.log("synthetic operational notice", "stderr")]
        self.commands, self.queries = [], []
        self.rotated = self.drift = self.empty_analytics = self.truncated = False
        self.wrong_node = self.wrong_window = self.warning = False
        self.leak_response = None
        self.gateway_reads = 0

    def access_line(self):
        return ('127.0.0.1 - - [10/Dec/2026:06:00:00 +0000] "POST /e2e/s0/llm/v1/chat/completions HTTP/1.1" '
                '200 670 "-" "-" kong_request_id: "' + "c" * 32 + '"')

    def log(self, text, stream):
        return json.dumps({"log": text + "\n", "stream": stream, "time": (self.start + timedelta(seconds=1)).isoformat()})

    def runner(self, argv, *, env=None, input_data=None):
        self.commands.append(argv)
        self.assertNotIn(KEY, " ".join(argv))
        self.assertNotIn(HOP, " ".join(argv))
        self.assertNotIn(TOKEN, " ".join(argv))
        self.assertFalse(any(action in argv for action in ("create", "apply", "delete", "patch")))
        if argv[0] == self.config["analytics"]["cli_path"]:
            self.assertEqual(env["KONGCTL_DEFAULT_KONNECT_PAT"], TOKEN)
            if "organization" in argv:
                return 0, json.dumps({"id": "29a9ced1-f8a8-49b1-92dc-39673d10bfcb"}).encode()
            if "nodes" in argv:
                return 0, json.dumps([{"id": NODE_ID, "hostname": self.config["gateway"]["pod"],
                    "config_version": "test-config-1", "config_sync": {"state": "STATE_IN_SYNC"},
                    "compatibility_status": {"state": "COMPATIBILITY_STATE_FULLY_COMPATIBLE"}}]).encode()
            self.assertIn("https://us.api.konghq.com", argv)
            self.assertIn("/v2/metrics", argv)
            self.assertEqual(argv[argv.index("--body-file") + 1], "-")
            query = json.loads(input_data)
            self.queries.append(query)
            self.assertEqual(query["limit"], 10)
            self.assertEqual(query["filters"], [
                {"field": "ai_gateway", "operator": "in", "value": [GATEWAY_ID]},
                {"field": "ai_gateway_data_plane_node", "operator": "in", "value": [NODE_ID]}])
            if self.leak_response is not None:
                return 0, self.leak_response
            return 0, json.dumps({"data": [] if self.empty_analytics else [{"event": {
                "ai_gateway": GATEWAY_ID, "ai_gateway_data_plane_node": "wrong" if self.wrong_node else NODE_ID,
                "ai_request_count": 5, "total_tokens": 45, "cost": 0}}], "meta": {
                    "start": "2020-01-01T00:00:00Z" if self.wrong_window else query["time_range"]["start"],
                    "end": query["time_range"]["end"], "truncated": self.truncated,
                    "warnings": ["coarsened"] if self.warning else []}}).encode()
        if "get" in argv and "endpointslice" in argv:
            return 0, (UID + " true\n").encode()
        if "get" in argv and "pod" in argv:
            if any(value.startswith("-o=jsonpath=") for value in argv):
                return 0, (UID + "\n" + self.config["gateway"]["image"] + "\n0").encode()
            if self.config["node_reader"]["pod"] in argv:
                return 0, json.dumps(self.reader).encode()
            self.gateway_reads += 1
            gateway = deepcopy(self.gateway)
            if self.drift and self.gateway_reads > 1:
                gateway["metadata"]["uid"] = "different"
            return 0, json.dumps(gateway).encode()
        if "find" in argv:
            return 0, (CONTAINER_ID + "-json.log\n" + (CONTAINER_ID + "-json.log.1\n" if self.rotated else "")).encode()
        if "head" in argv:
            self.assertEqual(argv[-1], "/var/lib/docker/containers/" + CONTAINER_ID + "/" + CONTAINER_ID + "-json.log")
            return 0, ("\n".join(self.lines) + "\n").encode()
        self.fail("unexpected read command")

    def collect(self):
        return collect_host_observations(self.config, runner=self.runner, environ={"KONNECT_TOKEN": TOKEN})

    def test_bound_sources_and_analytics_are_read_only_and_do_not_issue_full_s0_acceptance(self):
        report = self.collect()
        self.assertEqual(report["coverage"]["status"], "PASS", report)
        self.assertEqual(report["full_s0_acceptance"], "NOT_EVALUATED")
        self.assertEqual(report["gateway_posts"], 0)
        self.assertEqual(report["runtime_mutations"], 0)
        self.assertEqual(len(self.queries), 1)
        self.assertEqual(report["diagnostics"]["analytics"]["metrics"]["ai_request_count"], 5)
        for value in (KEY, TOKEN, "synthetic operational notice", self.access_line()):
            self.assertNotIn(value, json.dumps(report))

    def test_reader_must_be_existing_read_only_same_node_and_owner(self):
        for field in ("readOnly", "node", "owner", "uid"):
            with self.subTest(field=field):
                before = deepcopy(self.reader)
                if field == "readOnly": self.reader["spec"]["containers"][0]["volumeMounts"][0]["readOnly"] = False
                if field == "node": self.reader["spec"]["nodeName"] = "different"
                if field == "owner": self.reader["metadata"]["ownerReferences"][0]["uid"] = "different"
                if field == "uid": self.reader["metadata"]["uid"] = "different"
                report = self.collect()
                self.assertEqual(report["planes"]["dp_access"]["status"], "UNCONFIRMED")
                self.reader = before

    def test_rotated_truncated_malformed_and_stale_sources_never_pass(self):
        self.rotated = True
        self.assertEqual(self.collect()["planes"]["dp_access"]["status"], "UNCONFIRMED")
        self.rotated = False
        self.lines = ["x" * 1048576]
        self.assertEqual(self.collect()["planes"]["dp_access"]["status"], "UNCONFIRMED")
        self.lines = ['{"not":"a Docker envelope"}']
        self.assertEqual(self.collect()["planes"]["dp_access"]["status"], "UNCONFIRMED")
        self.gateway["metadata"]["creationTimestamp"] = (self.start - timedelta(minutes=3)).isoformat()
        self.assertEqual(self.collect()["planes"]["dp_access"]["status"], "UNCONFIRMED")

    def test_no_stderr_positive_control_is_not_a_pass(self):
        self.lines = [self.log(self.access_line(), "stdout")]
        report = self.collect()
        self.assertEqual(report["planes"]["dp_access"]["status"], "PASS")
        self.assertEqual(report["planes"]["dp_error"]["status"], "UNCONFIRMED")

    def test_source_uid_drift_stops_acceptance(self):
        self.drift = True
        self.assertEqual(self.collect()["planes"]["dp_access"]["status"], "UNCONFIRMED")

    def test_source_leaks_are_reported_without_raw_output(self):
        self.lines.append(self.log(PII_SENTINELS[0] + KEY, "stderr"))
        report = self.collect()
        self.assertEqual(report["coverage"]["status"], "FAIL")
        self.assertNotIn(KEY, json.dumps(report))
        self.assertNotIn(PII_SENTINELS[0], json.dumps(report))

    def test_live_hop_key_is_scanned_in_logs_and_analytics_without_becoming_report_data(self):
        self.lines.append(self.log(HOP, "stderr"))
        report = self.collect()
        self.assertEqual(report["planes"]["dp_error"]["status"], "FAIL")
        self.lines.pop()
        self.leak_response = json.dumps({"copied": HOP}).encode()
        report = self.collect()
        self.assertEqual(report["planes"]["konnect_analytics"]["status"], "FAIL")
        self.assertNotIn(HOP, json.dumps(report))

    def test_analytics_empty_wrong_node_coarsened_warning_and_truncation_stay_unknown(self):
        for field in ("empty_analytics", "wrong_node", "wrong_window", "warning", "truncated"):
            with self.subTest(field=field):
                setattr(self, field, True)
                self.assertEqual(self.collect()["planes"]["konnect_analytics"]["status"], "UNCONFIRMED")
                setattr(self, field, False)

    def test_analytics_pin_or_node_config_mismatch_never_queries(self):
        self.config["analytics"]["cli_sha256"] = "0" * 64
        self.assertEqual(self.collect()["planes"]["konnect_analytics"]["status"], "UNCONFIRMED")
        self.assertEqual(self.queries, [])
        self.config["analytics"]["cli_sha256"] = hashlib.sha256(Path(self.config["analytics"]["cli_path"]).read_bytes()).hexdigest()
        self.config["analytics"]["config_version"] = "different"
        self.assertEqual(self.collect()["planes"]["konnect_analytics"]["status"], "UNCONFIRMED")
        self.assertEqual(self.queries, [])

    def test_analytics_leak_survives_even_a_malformed_response(self):
        self.leak_response = ('{"copied":"' + KEY + '"').encode()
        report = self.collect()
        self.assertEqual(report["planes"]["konnect_analytics"]["status"], "FAIL")
        self.assertNotIn(KEY, json.dumps(report))

    def test_malformed_analytics_shapes_stay_unknown_without_exceptions_or_queries_retried(self):
        for body in ({"data": [None], "meta": {}}, {"data": [], "meta": None},
                     {"data": [{"event": []}], "meta": {"truncated": False}},
                     {"data": [], "meta": {}, "echo": "non-metric"}):
            with self.subTest(body=body):
                self.queries = []
                self.leak_response = json.dumps(body).encode()
                result = self.collect()
                self.assertEqual(result["planes"]["konnect_analytics"]["status"], "UNCONFIRMED")
                self.assertEqual(len(self.queries), 1)

    def test_expired_scope_and_default_describe_do_not_read_keys_or_connect(self):
        self.config["window_start"] = (self.start - timedelta(hours=1)).isoformat()
        self.config["caller_key_file"] = "/nonexistent-private-key"
        with self.assertRaises(ValueError): self.collect()
        self.assertEqual(self.commands, [])
        config = Path(self.temp.name) / "describe.json"
        config.write_text(json.dumps({"caller_key_file": "/nonexistent-private-key"}))
        result = subprocess.run([sys.executable, "-B", str(Path(__file__).with_name("s0_host_observations.py")),
                                 "--config", str(config), "--harness-report", "/nonexistent-harness-report"],
                                capture_output=True, check=True,
                                env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)})
        self.assertFalse(json.loads(result.stdout)["connections"])

    def harness(self, host):
        report = {"schema": "e2e.s0-gateway-case/v1", "execution_kind": "real-gateway-target", "case": "S0-01",
            "behavior_status": "PASS", "gateway_posts": 1, "s0_acceptance": "NOT_EVALUATED",
            "observations": {"identity": deepcopy(host["identity"])},
            "privacy_coverage": {"status": "UNCONFIRMED"},
            "planes": {name: {"status": "PASS", "complete": True, "scanned_bytes": 10} for name in REQUIRED_PLANES}}
        for name in ("run_id", "window_start", "window_end", "gateway_request_id", "http_status"):
            report[name] = host[name]
        for name in ("dp_access", "dp_error", "konnect_analytics"):
            report["planes"][name] = {"status": "UNCONFIRMED", "complete": False, "scanned_bytes": 0}
        return report

    def test_merge_requires_same_run_and_preserves_original_unknown_and_full_s0_boundary(self):
        host = self.collect()
        original = self.harness(host)
        saved = deepcopy(original)
        merged = merge_host_observations(original, host)
        self.assertEqual(merged["privacy_coverage"]["status"], "PASS")
        self.assertEqual(merged["original_harness_privacy_coverage"]["status"], "UNCONFIRMED")
        self.assertEqual(merged["s0_acceptance"], "NOT_EVALUATED")
        self.assertEqual(original, saved)
        for field in ("run_id", "window_end", "gateway_request_id", "http_status"):
            wrong = deepcopy(host)
            wrong[field] = "different"
            with self.subTest(field=field), self.assertRaises(ValueError):
                merge_host_observations(original, wrong)
        wrong = deepcopy(host)
        wrong["identity"]["pod_uid"] = "different"
        with self.assertRaises(ValueError): merge_host_observations(original, wrong)

    def test_merge_never_overwrites_leak_or_missing_evidence_with_pass(self):
        host = self.collect()
        original = self.harness(host)
        original["planes"]["tempo"] = {"status": "FAIL", "complete": True, "scanned_bytes": 10}
        self.assertEqual(merge_host_observations(original, host)["privacy_coverage"]["status"], "FAIL")
        host["planes"]["dp_error"] = {"status": "UNCONFIRMED", "complete": False, "scanned_bytes": 0}
        original["planes"]["tempo"]["status"] = "PASS"
        self.assertEqual(merge_host_observations(original, host)["privacy_coverage"]["status"], "UNCONFIRMED")
        original["planes"]["dp_access"] = {"status": "FAIL", "complete": True, "scanned_bytes": 10}
        self.assertEqual(merge_host_observations(original, host)["planes"]["dp_access"]["status"], "FAIL")

    def test_tool_only_exclusion_needs_zero_rpc_and_cannot_hide_a_failure(self):
        host = self.collect()
        original = self.harness(host)
        original["case"] = "S0-05-response"
        original["planes"]["pii_output"] = {"status":"UNCONFIRMED","complete":False,"scanned_bytes":0}
        original["fixture_counts"] = {"rpc_calls":{"output":0}}
        original["unexercised_planes"] = {"pii_output":"2.3.3 tool-only content:null; no tool-argument sanitization proof"}
        merged = merge_host_observations(original, host)
        self.assertEqual(merged["privacy_coverage"]["status"], "PASS")
        self.assertEqual(len(merged["privacy_coverage"]["required_planes"]), 11)
        self.assertIn("pii_output", merged["unexercised_planes"])
        for mutation in ("missing_reason", "called_rpc", "hidden_fail"):
            wrong=deepcopy(original)
            if mutation=="missing_reason":wrong.pop("unexercised_planes")
            elif mutation=="called_rpc":wrong["fixture_counts"]["rpc_calls"]["output"]=1
            else:wrong["planes"]["pii_output"]={"status":"FAIL","complete":True,"scanned_bytes":10}
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                merge_host_observations(wrong, host)
        wrong=deepcopy(original)
        wrong["case"]="S0-01"
        self.assertEqual(merge_host_observations(wrong, host)["privacy_coverage"]["status"], "UNCONFIRMED")

    def test_failed_or_unit_harness_does_not_start_host_reads(self):
        config = Path(self.temp.name) / "config.json"
        harness = Path(self.temp.name) / "harness.json"
        config.write_text(json.dumps(self.config))
        for body in ({"behavior_status": "FAIL", "execution_kind": "real-gateway-target"},
                     {"behavior_status": "PASS", "execution_kind": "local-fixture-unit"}):
            harness.write_text(json.dumps(body))
            with patch.object(sys, "argv", ["host", "--config", str(config), "--execute", "--harness-report", str(harness)]), \
                    patch("sys.stdout", new_callable=io.StringIO), \
                    patch("s0_host_observations.collect_host_observations") as collect, \
                    self.assertRaises(SystemExit) as stopped:
                main()
            self.assertEqual(stopped.exception.code, 1)
            collect.assert_not_called()


if __name__ == "__main__":
    unittest.main()
