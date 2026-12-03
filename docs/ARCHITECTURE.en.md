# Demo architecture

> 日本語: [ARCHITECTURE.md](ARCHITECTURE.md)

This page explains how the existing demo relates to the Agent MCP End-to-End extension, including components, runtime locations, and request flow. Read [Status](testing/STATUS.en.md) for availability and versions and [Operations](testing/OPERATIONS.en.md) for setup and shutdown.

## Distinguish registrations from diagram roles

Current AI Gateway names are Insurance Guide (demo) and Weather Guide (demo); both MCPs are Conversion Listeners. The registrations are hosted on shared `local-ai-gateway`. A separate worktree manages the Gateway and Guide registrations; this repo now owns the two MCP declarations and their management namespace. A/B in the adopted diagram are the UI and delegation roles, not a one-to-one mapping to these two Guides. Standard Gateway/Context Mesh-generated MCP is a separate feature and endpoint. See the [README environment table](../README.en.md#current-environments-and-access) for current registrations, access, and authentication.

## Current deployment

[![Current deployment and registrations](assets/diagrams/current-deployment.png)](https://picketfence-labs.github.io/diagrams/9117547914a2/)

Separate Guide registration from its runtime and Conversion Listeners from Context Mesh-generated MCP. The overview below is the adopted future dedicated E2E design.

## Actors and runtime boundaries

[![Adopted design overview. A2A and full observability remain in progress.](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

Select the image to open its interactive Archify diagram.

Read left to right from the user to conversational Agent A and task Agent B. Agent B uses the LLM path above and the tool path on the right; the observability layer below helps inspect the run. Konnect is the SaaS management plane for configuration, generation, and cost analytics. The boundary represents local execution on a Mac, centered on Minikube. The dedicated AI Gateway Pod/container placement is not fixed yet.

The diagram represents the shared LLM path with an arrow from Agent B and represents cross-hop telemetry with one arrow. It does not mean Agent B forwards all logs. Kong Operator and OTel Operator are separate controllers: Kong handles Konnect synchronization; OTel handles Python SDK injection.

## Existing and added components

| Component | Role and location | Status |
|---|---|---|
| Chat UI | Minikube `demo`, or a local Next.js server. The browser displays UI; the server calls LLM/MCP | Existing |
| Agent B / A2A | Execute tasks in a process separate from the conversation | Not implemented |
| Standard Kong Gateway | Minikube `default`; MCP entry and regular MCP Proxy | Existing, plus a bounded Proxy check |
| Generated MCP servers | Konnect generates FastMCP code; a runner starts it with Code Mode | Existing Weather/Insurance; mixed server registered and read-only round trip verified |
| Weather API | Minikube `demo`; synthetic cities and temperatures | Existing |
| Insurance APIs | Minikube `insurance`; six business APIs | Existing |
| AI Gateway | Shared LLM entry, three guard stages, model switching | Real plugins tested with stubs; permanent deployment pending |
| KongAI / Lakera | External model supply and guard evaluation | Live calls in the new design not accepted yet |
| Kong / OTel Operator | Minikube controllers for DP/MCP resources and selected SDK injection | Existing Kong; additional OTel installed |
| Observability | Bodies in Loki, spans in Tempo, linked in Grafana, collected by Alloy | Legacy Loki/Promtail/Grafana exist; new path pending |

## Tools and business data

[![The path joining API and remote MCP sources.](assets/diagrams/e2e-tool-path.png)](https://picketfence-labs.github.io/diagrams/7bc859f8b7c9/)

Select the image to open its interactive Archify diagram.

The existing UI connects directly to the Weather and Insurance MCP servers. The extension delegates from Agent A to B over A2A; B uses a new mixed MCP server. Insurance is an OpenAPI-backed API source. Weather is a remote MCP source through a regular Gateway MCP Proxy. The registration check uses the Insurance Product API as its API-source control; integrating all six APIs is a later check.

The external MCP tools are `list_tools`, `search`, `get_schema`, and `execute`. The agent discovers API tools, checks their schemas, then calls and aggregates data inside the Code Mode sandbox. This does not create a Pod for each question. Use the source-prefixed tool names returned by discovery.

Standard Gateway 3.x and AI Gateway 2.x have different roles. Weather uses the regular `ai-mcp-proxy` plugin on standard Gateway. This does not imply that an AI Gateway MCP entity is a supported Context Mesh source.

## LLM protection and model switching

[![Apply Sanitizer before Lakera in both directions.](assets/diagrams/e2e-llm-guards.png)](https://picketfence-labs.github.io/diagrams/d4cf730f155e/)

Select the image to open its interactive Archify diagram.

Requests pass through input Sanitizer, Lakera, the output Sanitizer stage, then KongAI. Responses retrace the path, so output sanitization precedes Lakera. These are three logical Route stages, not necessarily three Gateway instances. The path adds two local hops but makes one real LLM call. Separating wrapper and Provider usage/cost still needs acceptance.

Buffered responses are the initial assurance target. Live classifier backends, live Lakera, incremental SSE, and protected sinks under rejection/failure still need validation. This LLM path does not by itself protect every A2A/MCP/API body.

Use Models labeled `labels.source=kongai`. The planned sequence is Gemini, then Claude Opus, then Gemini again. Keep the Agent endpoint, logical Model, code, environment, and image fixed; change only provider/target in the dedicated slice with kongctl. Check aliases, prices, quota, and tool/usage compatibility before running. Do not overwrite shared Models.

## Management, logs, cost, and traces

[![Treat management and telemetry separately from business traffic.](assets/diagrams/e2e-control-observability.png)](https://picketfence-labs.github.io/diagrams/8adf686f2f45/)

Select the image to open its interactive Archify diagram.

An init container fetches Konnect-generated code and a runner starts it. Do not edit generated app.py directly. Kong Operator manages DP/MCP resources. OTel Operator injects the SDK only into Python workloads matching the project label and namespace selectors. An installed Operator does not mean every existing MCP server is instrumented.

| Destination | Information |
|---|---|
| Konnect | Models, tokens, cost attribution, Gateway analytics |
| Loki | Protected request/response bodies, rejections, errors, truncation |
| Tempo | Spans, actual parents, duration within a trace |
| Grafana | Links between Loki and Tempo |
| Alloy | Log/OTLP collection and forwarding |

The trace target is UI, Agent A, A2A, Agent B, MCP, API, plus LLM calls. The bounded evidence currently covers MCP to API and an OTLP sink, not the complete path or Tempo. Matching run IDs alone does not prove a single trace. Remove original PII and credentials before storage; retention and body limits will be fixed during implementation.

## Sources of truth and ownership

Application sources live in `chat-ui/` and the future Agent service. Runtime declarations live in `deploy/`. New AI entities are planned for kongctl declarations. The normal Source/Server procedure uses the administrator’s Konnect UI. The 12/3 P1 run created its dedicated Source/interface/mappings through the bounded bootstrap script and `config/context-mesh/p1-mixed.json`; the validation record distinguishes this API run from the normal UI procedure. Generated code goes to the Operator-managed runtime. Use one writer per resource. Keep concrete IDs, secrets, and environment receipts out of public documentation.

Continue with [Status](testing/STATUS.en.md), [Demo](DEMO.en.md), [Operations](testing/OPERATIONS.en.md), and [Testing](testing/README.en.md). The [Design Brief](development/design-brief.en.md), [ADRs](development/decisions/), and [E2E engineering entry](testing/p1/README.en.md) explain decisions and bounded probes.

