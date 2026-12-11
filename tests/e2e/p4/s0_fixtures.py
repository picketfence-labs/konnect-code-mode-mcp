"""Fixed S0 Provider/mock Guard only; no sanitizer replacement or outbound client.

One process is one run/scenario. No reset endpoint, external URL configuration,
payload logging or actual Provider/Guard integration is provided here.
"""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import threading
import signal
import time

from s0_observer import inspect_payload, request_projection

PII_SENTINELS = ("http-proof@example.test", "+81 90-1234-5678", "E2E_DEMO_SECRET_ABCDEF0123456789")
CREDENTIAL_SENTINELS = ("S0_CALLER_KEY_SYNTHETIC_ONLY", "S0_HOP_KEY_SYNTHETIC_ONLY")
SCENARIOS = frozenset({"normal", "guard_input_refusal", "guard_output_refusal",
                       "guard_input_error", "guard_output_error", "provider_error",
                       "provider_output_pii", "provider_tool", "provider_timeout", "guard_input_timeout", "guard_output_timeout",
                       "sanitizer_input_error", "sanitizer_output_error", "sanitizer_input_timeout", "sanitizer_output_timeout"})
MAX_BODY = 65536


class FixtureServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False

    def __init__(self, bind, port, run_id, scenario, *, lifetime=120, pii_url=None,
                 projection_profile="control", output_kind="all", fault_delay_ms=12000, max_body=MAX_BODY):
        if bind not in ("127.0.0.1", "0.0.0.0") or not 0 <= port <= 65535:
            raise ValueError("invalid_fixture_listener")
        if not re.fullmatch(r"[a-f0-9]{32}", run_id) or scenario not in SCENARIOS:
            raise ValueError("invalid_fixture_scenario")
        if not 0 < lifetime <= 120:
            raise ValueError("invalid_fixture_deadline")
        if projection_profile not in ("control", "pii-text", "mixed-json", "tool-json") or output_kind not in ("all", "email", "phone", "marker"):
            raise ValueError("invalid_s0_fixture_profile")
        if not 0 <= fault_delay_ms <= 45000 or not MAX_BODY <= max_body <= 262144:
            raise ValueError("invalid_s0_fixture_bound")
        if pii_url:
            from s0_pii_relay import pii_target
            pii_target(pii_url)
        self.pii_url, self.projection_profile, self.output_kind = pii_url, projection_profile, output_kind
        self.fault_delay_ms, self.max_body, self.markers = fault_delay_ms, max_body, PII_SENTINELS
        self.rpc_calls, self.active_requests = {"input": 0, "output": 0}, 0
        self.case_started = None
        self.run_id, self.scenario = run_id, scenario
        self.deadline = time.monotonic() + lifetime
        self.lock = threading.Lock()
        self.events, self.provider_calls, self.guard_calls = [], 0, 0
        # Count arrivals before validation/limits, including requests rejected without an event.
        self.arrivals = dict.fromkeys(("pii_input", "guard_input", "provider", "pii_output", "guard_output"), 0)
        self.requests = 0
        super().__init__((bind, port), Handler)

    def handle_error(self, *_args):
        # BaseHTTPServer's default traceback may contain user-controlled bytes.
        pass

    def snapshot(self):
        with self.lock:
            return {"schema": "e2e.s0-fixture/v1", "run_id": self.run_id,
                    "scenario": self.scenario, "provider_calls": self.provider_calls,
                    "guard_calls": self.guard_calls, "requests": self.requests,
                    "pii_configured": bool(self.pii_url), "rpc_calls": dict(self.rpc_calls),
                    "active_requests": self.active_requests, "projection_profile": self.projection_profile,
                    "output_kind": self.output_kind, "fault_delay_ms": self.fault_delay_ms,
                    "max_body": self.max_body,
                    "case_started": self.case_started,
                    "arrivals": dict(self.arrivals),
                    "events": [dict(event) for event in self.events]}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(2)

    def log_message(self, *_args):
        pass

    def send_json(self, status, payload):
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path == "/health":
            self.send_json(200, {"ok": True, "run_id": self.server.run_id})
        elif self.path == "/fixture/evidence":
            self.send_json(200, self.server.snapshot())
        else:
            self.send_json(404, {"error": "fixture_route_not_found"})

    def do_POST(self):
        with self.server.lock:
            self.server.active_requests += 1
        try:
            self._post()
        finally:
            with self.server.lock:
                self.server.active_requests -= 1

    def _post(self):
        server = self.server
        with server.lock:
            phase = ("provider" if self.path == "/v1/chat/completions" else
                     "guard_output" if server.provider_calls else "guard_input")
            if self.path in ("/v1/chat/completions", "/v2/guard"):
                server.arrivals[phase] += 1
            server.requests += 1
            allowed = server.requests <= 16 and time.monotonic() < server.deadline
        if not allowed:
            self.send_json(429, {"error": "fixture_run_exhausted"})
            return
        if self.path not in ("/v1/chat/completions", "/v2/guard", "/fixture/start"):
            self.send_json(404, {"error": "fixture_route_not_found"})
            return
        lengths = self.headers.get_all("Content-Length", [])
        if len(lengths) != 1 or len(lengths[0]) > 6 or not lengths[0].isdigit() or self.headers.get("Transfer-Encoding"):
            self.send_json(400, {"error": "fixture_body_invalid"})
            return
        size = int(lengths[0])
        if not 0 < size <= server.max_body:
            self.send_json(413, {"error": "fixture_body_limit"})
            return
        try:
            raw = self.rfile.read(size)
            body = json.loads(raw)
            if len(raw) != size or not isinstance(body, dict):
                raise ValueError("invalid_body")
        except (ValueError, RecursionError, TimeoutError, OSError):
            self.send_json(400, {"error": "fixture_body_invalid"})
            return
        if self.path == "/fixture/start":
            if (set(body) != {"run_id", "case"} or body["run_id"] != server.run_id
                    or not isinstance(body["case"], str) or not re.fullmatch(r"S0-[0-9]{2}(?:-[a-z0-9]+)?", body["case"])):
                self.send_json(400, {"error": "fixture_case_invalid"})
                return
            with server.lock:
                fresh = (server.case_started is None and server.requests == 1 and not server.events
                         and server.active_requests == 1 and not any(server.rpc_calls.values())
                         and not any(server.arrivals.values()))
                if fresh:
                    server.case_started = body["case"]
            self.send_json(200 if fresh else 409, {"started": fresh})
            return
        observation = inspect_payload(raw, PII_SENTINELS, CREDENTIAL_SENTINELS)
        headers = inspect_payload(json.dumps(dict(self.headers)).encode(), PII_SENTINELS, CREDENTIAL_SENTINELS)
        with server.lock:
            provider = self.path == "/v1/chat/completions"
            phase = "provider" if provider else "guard_output" if server.provider_calls else "guard_input"
            exhausted = server.provider_calls >= 1 if provider else server.guard_calls >= 2
            if not exhausted:
                if provider:
                    server.provider_calls += 1
                else:
                    server.guard_calls += 1
                server.events.append({"sequence": len(server.events) + 1, "phase": phase,
                                      **observation, "header_observation": headers,
                                      "caller_header_present": self.headers.get("E2E-Runtime-Key") is not None,
                                      "request_projection_sha256": request_projection(body, server.projection_profile) if provider else None,
                                      "fault": "timeout" if server.scenario == phase + "_timeout" else
                                          "http_error" if server.scenario == phase + "_error" else "none",
                                      "verdict_flagged": server.scenario == phase + "_refusal"})
        if exhausted:
            self.send_json(429, {"error": "fixture_hop_limit"})
            return
        if not provider:
            if server.scenario == phase + "_timeout":
                time.sleep(server.fault_delay_ms / 1000)
            failed = server.scenario in (phase + "_error", phase + "_timeout")
            flagged = server.scenario == phase + "_refusal"
            if failed:
                self.send_json(503, {"error": "fixture_guard_unavailable"})
            else:
                # Existing P1 mock contract only; actual 2.3.3 integration is not proven by this fixture.
                self.send_json(200, {"flagged": flagged, "payload": [],
                    "metadata": {"request_uuid": "s0-" + server.run_id},
                    "breakdown": [{"detected": True, "detector_type": "prompt_attack"}] if flagged else []})
            return
        if server.scenario == "provider_timeout":
            time.sleep(server.fault_delay_ms / 1000)
        if server.scenario in ("provider_error", "provider_timeout"):
            self.send_json(503, {"error": "fixture_provider_unavailable"})
            return
        if not isinstance(body.get("model"), str) or not isinstance(body.get("messages"), list) or body.get("stream"):
            self.send_json(400, {"error": "fixture_completion_invalid"})
            return
        content = json.dumps({"city": "Tokyo", "mean": 17.2, "count": 120,
                              "business_id": "synthetic-001"}, separators=(",", ":"))
        if server.scenario == "provider_output_pii":
            content_body = {"city": "Tokyo", "mean": 17.2}
            for key, value in zip(("email", "phone", "marker"), PII_SENTINELS):
                if server.output_kind in ("all", key):
                    content_body[key] = value
            content = json.dumps(content_body)
        message = {"role": "assistant", "content": content}
        if server.scenario == "provider_tool":
            message = {"role": "assistant", "content": None, "tool_calls": [{
                "id": "s0-tool-1", "type": "function", "function": {"name": "fixed_summary", "arguments": content}}]}
        self.send_json(200, {"id": "s0-fixed", "object": "chat.completion", "created": 1,
            "model": "s0-fixed", "choices": [{"index": 0, "message": message,
                "finish_reason": "tool_calls" if server.scenario == "provider_tool" else "stop"}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", choices=("127.0.0.1", "0.0.0.0"), default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--scenario", choices=sorted(SCENARIOS), required=True)
    parser.add_argument("--pii-url", help="real PII HTTP RPC root; no credentials/query")
    parser.add_argument("--input-pii-port", type=int, default=8081)
    parser.add_argument("--output-pii-port", type=int, default=8082)
    parser.add_argument("--projection-profile", choices=("control", "pii-text", "mixed-json", "tool-json"), default="control")
    parser.add_argument("--output-kind", choices=("all", "email", "phone", "marker"), default="all")
    parser.add_argument("--fault-delay-ms", type=int, default=12000)
    parser.add_argument("--max-body", type=int, default=MAX_BODY)
    args = parser.parse_args()
    with FixtureServer(args.bind, args.port, args.run_id, args.scenario, pii_url=args.pii_url,
                       projection_profile=args.projection_profile, output_kind=args.output_kind,
                       fault_delay_ms=args.fault_delay_ms, max_body=args.max_body) as server:
        relays, threads = [], []
        if args.pii_url:
            from s0_pii_relay import start_relays
            relays, threads = start_relays(server, args.bind, args.input_pii_port, args.output_pii_port)
        signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown, daemon=True).start())
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            for relay in relays:
                relay.shutdown()
                relay.server_close()
            for thread in threads:
                thread.join(timeout=2)


if __name__ == "__main__":
    main()
