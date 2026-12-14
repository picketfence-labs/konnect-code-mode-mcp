"""Readiness failure controls; fake Kubernetes/DNS responses, no live acceptance."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

from gateway_s0 import run_variant
from s0_fixture_readiness import service_name, verify_fixture_readiness

RUN = "a" * 32
SERVICE_UID = "12345678-1234-1234-1234-123456789abc"
POD_UID = "23456789-1234-1234-1234-123456789abc"
GATEWAY = {"context": "minikube", "namespace": "agent-mcp-e2e-demo", "pod": "e2e-ai-gateway-ab-cd",
           "pod_uid": SERVICE_UID, "container": "gateway", "image": "kong/gateway@sha256:" + "b" * 64}
FIXTURE = {"run_id": RUN, "service": service_name(RUN), "service_uid": SERVICE_UID,
           "pod": "e2e-s0-fixture-ab-cd", "pod_uid": POD_UID, "image": "kong/pii@sha256:" + "c" * 64}
IDENTITY = lambda _scope: {"verified": True, "restart_count": 1}


class ReadinessTests(unittest.TestCase):
    def setUp(self):
        self.service = {"metadata": {"uid": SERVICE_UID, "labels": {"e2e-run": RUN}},
                        "spec": {"clusterIP": "10.96.1.20", "selector": {"app": "fixture"},
                                 "ports": [{"port": p} for p in (8080, 8081, 8082)]}}
        self.pod = {"metadata": {"uid": POD_UID, "labels": {"e2e-run": RUN, "app": "fixture"}},
                    "spec": {"containers": [{"image": FIXTURE["image"]}]},
                    "status": {"podIP": "10.244.0.20", "conditions": [{"type": "Ready", "status": "True"}]}}
        self.slices = {"items": [{"endpoints": [{"targetRef": {"uid": POD_UID}, "conditions": {"ready": True},
                                                "addresses": ["10.244.0.20"]}],
                                  "ports": [{"port": p} for p in (8080, 8081, 8082)]}]}
        self.os_dns = (0, b"10.96.1.20 STREAM service\n10.96.1.20 DGRAM\n")
        self.kong_dns = (0, b'{"ip":"10.96.1.20","port":8080}\n')
        self.calls = []

    def runner(self, args):
        self.calls.append(args)
        if "getent" in args:return self.os_dns
        if "resty" in args:return self.kong_dns
        resource = args[args.index("get") + 1]
        return 0, json.dumps({"service": self.service, "pod": self.pod, "endpointslice": self.slices}[resource]).encode()

    def verify(self, fixture=None, identity=IDENTITY):
        return verify_fixture_readiness(GATEWAY, fixture or FIXTURE, runner=self.runner, identity_reader=identity)

    def test_ready_requires_both_resolvers_and_exact_target(self):
        report = self.verify()
        self.assertTrue(report["verified"])
        self.assertEqual(report["cluster_ip"], "10.96.1.20")
        self.assertTrue(any("getent" in c for c in self.calls))
        self.assertTrue(any("resty" in c for c in self.calls))

    def test_reused_service_name_stops_before_queries(self):
        f = dict(FIXTURE, service="e2e-s0-fixture")
        self.assertFalse(self.verify(f)["verified"])
        self.assertEqual(self.calls, [])

    def test_service_uid_or_selector_or_run_drift_rejected(self):
        for mutation in (lambda: self.service["metadata"].update(uid=POD_UID),
                         lambda: self.service["spec"].update(selector={"app": "other"}),
                         lambda: self.service["metadata"]["labels"].update({"e2e-run": "b" * 32})):
            original = copy.deepcopy(self.service);mutation()
            self.assertFalse(self.verify()["verified"]);self.service = original

    def test_pod_image_or_terminating_state_rejected(self):
        self.pod["spec"]["containers"][0]["image"] = "wrong"
        self.assertFalse(self.verify()["verified"])
        self.pod["spec"]["containers"][0]["image"] = FIXTURE["image"]
        self.pod["metadata"]["deletionTimestamp"] = "2026-12-10T00:00:00Z"
        self.assertFalse(self.verify()["verified"])

    def test_missing_unready_or_other_endpoint_rejected(self):
        original = copy.deepcopy(self.slices)
        for endpoints in ([], [{"targetRef": {"uid": POD_UID}, "conditions": {"ready": False}, "addresses": ["10.244.0.20"]}],
                          [{"targetRef": {"uid": SERVICE_UID}, "conditions": {"ready": True}, "addresses": ["10.244.0.20"]}]):
            self.slices["items"][0]["endpoints"] = endpoints
            self.assertFalse(self.verify()["verified"])
        self.slices = original

    def test_dns_error_mismatch_and_malformed_response_rejected(self):
        for response in ((1, b""), (0, b'{"ip":"10.96.1.21","port":8080}'), (0, b"not json")):
            self.kong_dns = response;self.assertFalse(self.verify()["verified"])
        self.kong_dns = (0, b'{"ip":"10.96.1.20","port":8080}')
        self.os_dns = (0, b"10.96.1.21 STREAM\n")
        self.assertFalse(self.verify()["verified"])

    def test_gateway_restart_during_check_rejected(self):
        snapshots = iter([{"verified": True, "restart_count": 1}, {"verified": True, "restart_count": 2}])
        self.assertFalse(self.verify(identity=lambda _scope: next(snapshots))["verified"])

    def test_unverified_gateway_prevents_fixture_queries(self):
        self.assertFalse(self.verify(identity=lambda _scope: {"verified": False})["verified"])
        self.assertEqual(self.calls, [])

    def test_malformed_fixture_scope_stops_without_http(self):
        with tempfile.TemporaryDirectory() as d:
            key = Path(d) / "caller.key";key.write_text("synthetic-private-key\n");key.chmod(0o600)
            for fixture in (None, [], {}, {"run_id": "b" * 32}):
                config = {"gateway_url": "http://localhost:18080", "fixture_url": "http://localhost:18081",
                          "run_id": RUN, "gateway": GATEWAY, "fixture": fixture, "caller_key_file": str(key)}
                report = run_variant(config, "S0-01", identity_reader=IDENTITY,
                    readiness_reader=lambda *_args: self.fail("invalid scope reached readiness reader"),
                    requester=lambda *_args: self.fail("invalid scope sent HTTP"))
                self.assertEqual(report["gateway_posts"], 0)
                self.assertEqual(report["reason"], "s0_fixture_readiness_unconfirmed")

    def test_no_http_or_fixture_start_when_readiness_is_unconfirmed(self):
        with tempfile.TemporaryDirectory() as d:
            key = Path(d) / "caller.key";key.write_text("synthetic-private-key\n");key.chmod(0o600)
            config = {"gateway_url": "http://localhost:18080", "fixture_url": "http://localhost:18081", "run_id": RUN,
                      "gateway": GATEWAY, "fixture": FIXTURE, "caller_key_file": str(key)}
            calls = []
            report = run_variant(config, "S0-01", identity_reader=IDENTITY,
                readiness_reader=lambda *_args: {"verified": False, "stage": "kong_dns"},
                requester=lambda *args: calls.append(args))
            self.assertEqual(report["gateway_posts"], 0)
            self.assertEqual(report["fixture_control_posts"], 0)
            self.assertEqual(report["reason"], "s0_fixture_readiness_unconfirmed")
            self.assertEqual(calls, [])


if __name__ == "__main__":unittest.main()
