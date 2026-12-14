"""S0-only byte-preserving PII RPC relay and bounded transport fault injection.

This is not a sanitizer. Success goes to the real PII service without changing
request/response bytes. Only verdicts/hashes reach the shared fixture evidence.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import http.client
import json
import threading
import time
from urllib.parse import urlsplit

from s0_observer import inspect_payload, projection_digest

MAX_RPC_BYTES = 262144


def pii_target(raw):
    url = urlsplit(raw)
    internal = url.hostname in ("127.0.0.1", "localhost", "::1",
                                "e2e-pii-service.agent-mcp-e2e-demo.svc.cluster.local")
    if (url.scheme != "http" or not internal or url.username or url.password
            or url.path not in ("", "/") or url.query or url.fragment):
        raise ValueError("invalid_s0_pii_target")
    return url


def rpc_observation(raw, markers, profile):
    result = {"original_present": False, "rpc_metadata_present": False,
              "sanitized_status": "UNCONFIRMED", "sanitized_projection_sha256": None, "sanitized_bytes": 0}
    scan = inspect_payload(raw, markers)
    result.update(original_present=scan["sentinel_present"], rpc_metadata_present=scan["metadata_present"])
    try:
        body = json.loads(raw)
        rows = body["result"]["text"]
        if body["jsonrpc"] != "2.0" or not rows or not all(isinstance(row["sanitized_text"], str) for row in rows):
            return result
        texts = [row["sanitized_text"] for row in rows]
        sanitized_scan = inspect_payload(json.dumps(texts, ensure_ascii=False).encode(), markers)
        result["sanitized_status"] = sanitized_scan["status"]
        result["sanitized_bytes"] = sanitized_scan["scanned_bytes"]
        if len(texts) == 1:
            result["sanitized_projection_sha256"] = projection_digest(texts[0], profile)
    except (ValueError, KeyError, TypeError, IndexError, RecursionError):
        pass
    return result


class PIIRelay(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, address, direction, fixture):
        if direction not in ("input", "output") or not fixture.pii_url:
            raise ValueError("s0_pii_connection_required")
        self.direction, self.fixture = direction, fixture
        self.target = pii_target(fixture.pii_url)
        super().__init__(address, RelayHandler)

    def handle_error(self, *_args):
        pass


class RelayHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(2)

    def log_message(self, *_args):
        pass

    def send_bytes(self, status, raw, content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        fixture, direction = self.server.fixture, self.server.direction
        with fixture.lock:
            fixture.arrivals["pii_" + direction] += 1
        if self.path != "/":
            self.send_bytes(404, b'{"error":"s0_rpc_path"}')
            return
        lengths = self.headers.get_all("Content-Length", [])
        if (len(lengths) != 1 or len(lengths[0]) > 6 or not lengths[0].isdigit()
                or not 0 < int(lengths[0]) <= MAX_RPC_BYTES or self.headers.get("Transfer-Encoding")):
            self.send_bytes(413, b'{"error":"s0_rpc_limit"}')
            return
        try:
            raw = self.rfile.read(int(lengths[0]))
            body = json.loads(raw)
            if len(raw) != int(lengths[0]) or body.get("method") != "llm.v1.sanitizePrompt" or "id" not in body:
                raise ValueError("invalid_rpc")
        except (ValueError, TypeError, AttributeError, RecursionError, TimeoutError, OSError):
            self.send_bytes(400, b'{"error":"s0_rpc_invalid"}')
            return
        with fixture.lock:
            allowed = (fixture.rpc_calls[direction] == 0 and fixture.requests < 16
                       and time.monotonic() < fixture.deadline)
            if allowed:
                fixture.requests += 1
                fixture.rpc_calls[direction] += 1
                fixture.active_requests += 1
                event = {"sequence": len(fixture.events) + 1, "phase": "pii_" + direction,
                         "fault": "none", "upstream_calls": 0, "ambiguous": False,
                         "status": "UNCONFIRMED", "upstream_status": None,
                         "request_sha256": inspect_payload(raw)["sha256"],
                         "response_sha256": None, "response_bytes": 0, "sanitized_bytes": 0, "original_present": False,
                         "rpc_metadata_present": False, "sanitized_status": "UNCONFIRMED",
                         "sanitized_projection_sha256": None,
                         "caller_header_present": self.headers.get("E2E-Runtime-Key") is not None}
                fixture.events.append(event)
        if not allowed:
            self.send_bytes(429, b'{"error":"s0_rpc_replay_or_deadline"}')
            return
        connection = None
        try:
            fault = fixture.scenario.removeprefix("sanitizer_" + direction + "_")
            if fixture.scenario in ("sanitizer_" + direction + "_error", "sanitizer_" + direction + "_timeout"):
                with fixture.lock:
                    event["fault"] = "http_error" if fault == "error" else "timeout"
                if fault == "timeout":
                    time.sleep(fixture.fault_delay_ms / 1000)
                self.send_bytes(503, b'{"error":"s0_injected_pii_transport_failure"}')
                return
            target = self.server.target
            connection = http.client.HTTPConnection(target.hostname, target.port or 80, timeout=30)
            with fixture.lock:
                event["upstream_calls"] = 1
            # No caller/hop credentials or other incoming headers are forwarded.
            connection.request("POST", "/", body=raw, headers={"Content-Type": "application/json"})
            response = connection.getresponse()
            received = response.read(MAX_RPC_BYTES + 1)
            if len(received) > MAX_RPC_BYTES or response.getheader("Content-Encoding"):
                raise ValueError("s0_rpc_response_limit_or_encoding")
            observation = rpc_observation(received, fixture.markers, fixture.projection_profile)
            with fixture.lock:
                event.update(observation, upstream_status=response.status,
                             response_sha256=inspect_payload(received)["sha256"], response_bytes=len(received))
                event["status"] = observation["sanitized_status"] if response.status == 200 else "UNCONFIRMED"
            # Intentionally preserve original_text inside this pre-Gateway RPC envelope.
            self.send_bytes(response.status, received, response.getheader("Content-Type", "application/json"))
        except (OSError, ValueError, http.client.HTTPException):
            with fixture.lock:
                event["ambiguous"] = event["upstream_calls"] > 0
            self.send_bytes(502, b'{"error":"s0_pii_transport_unconfirmed"}')
        finally:
            if connection:
                connection.close()
            with fixture.lock:
                fixture.active_requests -= 1


def start_relays(fixture, bind, input_port, output_port):
    servers, threads = [], []
    try:
        for direction, port in (("input", input_port), ("output", output_port)):
            server = PIIRelay((bind, port), direction, fixture)
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
            thread.start()
            servers.append(server)
            threads.append(thread)
    except Exception:
        for server in servers:
            server.shutdown()
            server.server_close()
        raise
    return servers, threads
