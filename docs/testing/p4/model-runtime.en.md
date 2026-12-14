# Guide model and MCP runtime

> 日本語: [model-runtime.md](model-runtime.md)

`services/guide-agent/`0.2.0 adds explicit model/MCP execution to the existing A2A host. Both deployed Guides remain the previous protocol canaries. No real KongAI call, new Pod image or ghcr publication has occurred. Return to [P4](README.en.md).

## Modes and communication

`AGENT_MODE=canary` still accepts only `canary`/`health`, with no model/MCP/business calls. `live` names the configured model/MCP runtime mode; it does not prove the endpoint is a real Provider rather than a fixture. Missing/unknown modes or incomplete configuration fail startup.

The A2A host streams progress with SSE while model requests use buffered Chat Completions. UI A2A mode uses the standard middleware to keep model upstream requests buffered while preserving UI SSE. A Guide exposes only four Context Mesh meta-tools, checks schemas and executes Code Mode. Model-only answers, MCP tool errors and empty final answers cannot pass. An execute count alone does not prove correct business values or all downstream API calls; real golden-data checks remain pending.

| Variable | Contract |
|---|---|
| `GUIDE_ROLE` | `insurance` or `weather`, set in separate Deployments |
| `AGENT_PUBLIC_BASE_URL` | Gateway A2A base URL advertised by the existing host's Card |
| `GUIDE_LLM_BASE_URL` | Gateway OpenAI-compatible base URL; SDK appends `/chat/completions` |
| `GUIDE_LLM_MODEL` | Fixed logical Model; no Gemini/Opus target names embedded in code |
| `GUIDE_LLM_API_KEY`, `GUIDE_LLM_HEADERS_JSON` | Server-side Secret-supplied Bearer or headers; at least one setting is required |
| `GUIDE_MCP_URL` | Approved read/nonpersistent-simulation Context Mesh endpoint, starting with `/mcp/` |
| `GUIDE_MCP_HEADERS_JSON` | Separate MCP headers; never reuse model authentication automatically |

Model/MCP destinations must be HTTP(S) loopback or `.svc.cluster.local`, without userinfo/query/fragment or redirects. Management PATs are not auto-loaded; secrets never enter the browser. See `services/guide-agent/.env.example`. Node does not load that file automatically.

## Source constraints and stopping

Before model traffic, verify four meta-tools and inspect the catalog. Unexpected mutation or unknown operation names fail. This detects name drift; it is not API authorization. Source/mapping configuration must restrict HTTP methods/paths to reads and nonpersistent simulation, with generated-code and real-result verification.

On December5, mappings/controls restricted the dedicated mixed server to17 API read/simulation operations plus four remote tools (catalog21). Legacy Insurance still exposes32 operations including mutations; do not use it unchanged for the new runner. Dedicated Product health/Weather goldens and local model-fixture/A2A/Guide SDK→actual MCP integration passed. Full Insurance business/real Provider acceptance remains pending. See [profile and checks](README.en.md#verify-read-only-sources-and-actual-mcp).

Model execution has at most six steps,2048 output tokens per request and zero retries. MCP tool retries are also zero. The overall timeout is90 seconds; initialization is15 seconds. Tool output and final answers each have a64KiB limit. Cancellation propagates to model/MCP requests; session close uses a separate three-second signal. Real downstream Code Mode/API termination has not been demonstrated.

Logs contain role/status, logical Model, actual model HTTP request count, MCP execute count, steps, usage and catalog count/hash. They contain no raw questions/results, credentials or URLs. Protected full-hop body storage and parent traces require the separate observability implementation and remain unfinished.

## Verify Guide trace propagation

The source uses OpenTelemetry API1.9.0 to create `guide.task` and actual `mcp.call` spans from incoming W3C trace context. Model calls carry HTTP trace headers. MCP `tools/call` also carries `params._meta.traceparent`. The pinned MCP SDK2.0.44 has no public per-call `_meta` argument, so the HTTP transport adds trace context while preserving existing protocol metadata and business arguments.

Authentication header configuration rejects pinned traceparent, tracestate, baggage and run IDs. The transport drops baggage and tracestate and accepts only32-character hexadecimal run IDs. Metrics include valid trace/span/run IDs. Spans record operation/run identity without questions, results, credentials or exception bodies.

This source does not initialize an SDK or exporter. A runtime SDK/context manager is required; an uninitialized API remains a no-op. Permanent Pod injection/bootstrap, OTLP export, UI/Gateway full-hop traces and protected body storage remain pending.

Twenty existing contracts plus four new ones passed on host Node23.6.1 and pinned Node22.23.5 with UID10001, read-only root and no external network. An in-memory SDK2.12.0 verifies concurrent A2A trace isolation, real SDK parent spans, model headers/MCP `_meta`, preserved metadata/credentials, dropped baggage, fixed error status and ended spans. Models and MCP are synthetic fixtures. See [checks and limits](../evidence/p4-2026-12-04/guide-trace-20261205.json).

The test SDK, context manager and propagator are dev dependencies. The production Dockerfile retains `--omit=dev` and includes the API without these SDK implementations.

## Propagate UI context to A2A and model calls

The server-side UI derives A2A/model request headers from the current SDK span. Both paths carry the same trace context and a run ID derived from the trace ID. Baggage/tracestate and stale tracing values in authentication configuration are not forwarded. A2A cancellation retains the original headers. Completion/failure metrics include valid trace/span/run IDs.

No ID is invented when the API/SDK is uninitialized. Next.js/Node SDK bootstrap/export and actual Gateway/Guide/Context Mesh/API/Tempo linkage remain pending. Endpoints, logical Models, the screen and SSE contracts are unchanged.

All11 UI contracts (eight existing plus three new) passed on host Node23.6.1 and pinned Node22.23.5 with UID10001, read-only root and no external network. Two concurrent contexts reach real HTTP model/A2A fixtures with separate trace identities and preserved credentials. Type checking and production build passed in an isolated copy of tracked files and the fixed lock, excluding the real `.env.local`. See [checks and limits](../evidence/p4-2026-12-04/ui-trace-context-20261205.json).

## Validate with deterministic fixtures

Use the lock in `services/guide-agent/`: AI SDK7.0.92, MCP2.0.44, OpenAI-compatible3.0.44, A2A SDK1.3.0 and Express5.3.0.

```bash
npm ci --ignore-scripts --omit=optional --no-audit --no-fund
```

```bash
npm test
```

Twenty contracts passed: nine existing A2A contracts plus eleven runtime contracts. They cover both role loops, schema/execute/results, A2A host integration, cancellation during a model request, separate authentication, unsafe catalogs/extra meta-tools, zero503 retries, failed/empty/model-only results and session cleanup.

The same20 passed in the pinned Node22.23.5 image with UID10001, read-only root and no external network. Models and MCP use local synthetic fixtures; real KongAI/Lakera/business calls are zero. Existing entrypoint mode rejection and both role canaries also passed. See [checks and limits](../evidence/p4-2026-12-04/guide-runtime-20261205.json).

Changing Guide modes, model/auth/guard settings and MCP restrictions requires the concrete deployment preview. Never use a local image config ID as a ghcr manifest digest.
