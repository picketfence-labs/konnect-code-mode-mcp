"""Regression for asynchronous API span arrival, observed in the first live canary."""
import base64
import copy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
from e2e_p3_native_probe import trace_ready


class NativeTraceReadiness(unittest.TestCase):
    def setUp(self):
        self.root = "0000000000000001"
        self.spans = [
            {"spanId": self.root, "_service": "p3-canary", "kind": 3},
            {"spanId": "0000000000000002", "parentSpanId": self.root, "_service": "context-mesh", "kind": 1},
            {"spanId": "0000000000000003", "parentSpanId": "0000000000000002", "_service": "context-mesh", "kind": "SPAN_KIND_CLIENT"},
            {"spanId": "0000000000000004", "parentSpanId": "0000000000000003", "_service": "insurance-api", "kind": "SPAN_KIND_SERVER"},
        ]

    def test_waits_for_api_even_after_many_other_spans(self):
        early = self.spans[:-1] + [{"spanId": f"{i:016x}", "parentSpanId": self.root, "_service": "context-mesh", "kind": 1} for i in range(10, 60)]
        self.assertFalse(trace_ready(early, self.root))

    def test_accepts_connected_api_after_arrival(self):
        self.assertTrue(trace_ready(self.spans, self.root))

    def test_rejects_orphaned_api(self):
        spans = copy.deepcopy(self.spans)
        spans[-1]["parentSpanId"] = "000000000000ffff"
        self.assertFalse(trace_ready(spans, self.root))

    def test_waits_for_the_client_root(self):
        self.assertFalse(trace_ready(self.spans[1:], self.root))

    def test_handles_otlp_base64_identifiers(self):
        spans = copy.deepcopy(self.spans)
        for span in spans:
            for key in ["spanId", "parentSpanId"]:
                if key in span:
                    span[key] = base64.b64encode(bytes.fromhex(span[key])).decode()
        self.assertTrue(trace_ready(spans, self.root))


if __name__ == "__main__":
    unittest.main()
