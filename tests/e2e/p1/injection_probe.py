"""Loaded by the unchanged runner after Python sitecustomize injection."""
import asyncio
import importlib.metadata
import json
import sys

from opentelemetry import trace
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.instrumentation.requests import RequestsInstrumentor

# Do not create/set a provider here: startup injection must already have done it.
provider = trace.get_tracer_provider()
if not hasattr(provider, "add_span_processor"):
    raise RuntimeError("startup injection did not initialize the SDK")
exporter = InMemorySpanExporter()
provider.add_span_processor(SimpleSpanProcessor(exporter))

from fastmcp import Client, FastMCP

mcp = FastMCP("e2e-injected-runner")


@mcp.tool()
def readiness() -> str:
    """Return a non-sensitive synthetic response."""
    return "ready"


async def run():
    with trace.get_tracer("e2e-injection-probe").start_as_current_span("probe-root") as root:
        recording = root.is_recording()
        trace_id = root.get_span_context().trace_id
        async with Client(mcp) as client:
            result = await client.call_tool("readiness", {})
    provider.force_flush()
    spans = list(exporter.get_finished_spans())
    native = [s for s in spans if s.instrumentation_scope.name == "fastmcp"]
    identifiers = {s.context.span_id for s in spans}
    native_connected = bool(native) and all(s.context.trace_id == trace_id and s.parent and s.parent.span_id in identifiers for s in native)
    output = result.data
    if output is None and result.content:
        output = result.content[0].text
    payload = {
        "schema": "agent-mcp-e2e-injected-runner/v1",
        "sdk_initialized_before_fastmcp": True,
        "provider_type": type(provider).__name__, "root_recording": recording,
        "requests_instrumented": RequestsInstrumentor().is_instrumented_by_opentelemetry,
        "native_span_count": len(native), "native_trace_parent_connected": native_connected,
        "tool_result_ok": output == "ready",
        "python_version": sys.version.split()[0],
        "versions": {n: importlib.metadata.version(n) for n in ["fastmcp", "opentelemetry-api", "opentelemetry-sdk", "opentelemetry-instrumentation-requests"]},
        "limits": ["Local Docker musl payload simulation", "No Kubernetes admission or OTLP export", "Synthetic in-memory MCP tool"],
    }
    payload["pass"] = bool(recording and native_connected and payload["requests_instrumented"] and payload["tool_result_ok"])
    print(json.dumps(payload))
    return payload["pass"]


if __name__ == "__main__":
    passed = asyncio.run(run())
    provider.shutdown()
    raise SystemExit(0 if passed else 1)
