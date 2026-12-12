# Demo architecture

> 日本語: [ARCHITECTURE.md](ARCHITECTURE.md)

This page explains how the existing demo relates to the Agent MCP End-to-End extension, including components, runtime locations, and request flow. Read [Status](testing/STATUS.en.md) for availability and versions and [Operations](testing/OPERATIONS.en.md) for setup and shutdown.

## Roles and Konnect registration names

The earlier “conversational Agent A” meant the Chat UI server's conversation/delegation logic. “Task Agent B” grouped the two domain Guides. Insurance and Weather do not map one-to-one to A and B.

| Component or registration | Role | Current implementation and target |
|---|---|---|
| Chat UI conversation logic | Converse with the user, delegate to the required Guide, and compose the answer | Next.js currently calls LLM/MCP directly. A2A delegation is pending. This does not imply a third, independently registered Konnect Agent already exists |
| Insurance Guide (demo) | Insurance domain Agent and A2A delegation target | Registered as `workshop-insurance-agent`; upstream runtime is not running. Integrate Insurance tools through Context Mesh |
| Weather Guide (demo) | Weather domain Agent and A2A delegation target | Registered as `workshop-world-weather-agent`; upstream runtime is not running. Integrate Weather tools through Context Mesh |

UI changes and additional Agents are allowed when needed. Acceptance prioritizes one smooth conversation, suitable protocols, observable delegation/results/failures, and a working demo. Component count and an unchanged screen are not goals. This revision changes documentation; it does not deploy runtimes or add Agents.

Shared `local-ai-gateway` currently hosts both Guide registrations and both Conversion Listeners. This repo owns the two MCP management namespaces, while hosting and old URLs remain. This is separate from standard Gateway/Context Mesh-generated MCP. The [README environment table](../README.en.md#current-environments-and-access) lists actual entry points and authentication.

## Two Gateways and Kubernetes placement

On 2026-12-03, the user approved **DP1 (Kong Gateway 3.15) and DP2 (AI Gateway 2.3.3) in the same Minikube cluster**. Dedicated DP2 deployment/connection was verified on December4; Guide runtime and traffic integration remain incomplete.

| Component | Target placement and responsibility | Status |
|---|---|---|
| Standard Kong Gateway 3.15 | Kubernetes, existing `default`; Context Mesh MCP entry, Weather MCP Proxy, and UI/API HTTP entry | Existing DP; bounded MCP/Proxy validation passed |
| Dedicated AI Gateway 2.3.3 | Kubernetes, dedicated `agent-mcp-e2e-demo`; A2A Agent entry, LLM protection/model switching, and cost attribution | Dedicated CP/DP deployed on December4, Pod Ready/Node Fully Compatible; Agent/Model configuration pending |
| Chat UI conversation logic | Extend the existing Kubernetes `demo` Deployment; delegate from one screen | Existing UI deployed; A2A integration pending |
| Insurance Guide / Weather Guide | Separate Deployments/Services in the dedicated Kubernetes namespace; custom images in ghcr, pinned by verified digest | Protocol canaries Ready; both direct A2A versions passed. [P4](testing/p4/README.en.md). Final ghcr/LLM/MCP integration pending |
| Generated Context Mesh MCP / business APIs / telemetry | Kubernetes; Kong Operator manages generated MCP, repo manifests own business/telemetry resources | Distinguish existing workloads from planned additions |
| Konnect / KongAI / Lakera | External management SaaS, model supply, and guard evaluation | Existing authentication, transmission, and cost acceptance conditions apply |

### Traffic through the two data planes

| Path | Protocol and responsibility |
|---|---|
| Browser → DP1 UI entry → Chat UI | HTTP; one screen for the user |
| Chat UI → DP2 → Insurance Guide / Weather Guide | A2A over HTTP; DP2 exposes Agent entries |
| Guides / Chat UI conversation logic → DP2 → KongAI | OpenAI-compatible HTTP; three input/output guard stages and model switching inside DP2 |
| Guides → DP1 → generated Context Mesh MCP | MCP over HTTP; Code Mode runs in a separate MCP Pod |
| Generated MCP → Insurance API / DP1 Weather Proxy → Weather MCP → API | HTTP API / remote MCP; combine API and MCP Sources |
| UI / DP1 / DP2 / Guides / MCP / APIs → telemetry | Protected body logs and OTLP; inspect Loki and Tempo through Grafana |

The three guard stages are **logical Routes inside the same DP2**. They do not add three AI Gateways or three data planes. The overview's user-to-UI arrow abstracts DP1's HTTP publication entry. Weather Proxy is a Route inside DP1, not another DP.

This demo combines the documented Kong Gateway control plane/Operator deployment path for Context Mesh with standalone AI Gateway 2.x model, Policy, and cost management. Generated MCP and native AI Gateway MCP entities are distinct resources. General direct-deployment or fronting capabilities are separate from this approved topology. Single-DP work is not an implementation dependency; [ADR0010](development/decisions/0010-two-dataplanes-kubernetes.en.md) records the decision.

We checked the original [Context Mesh constraints and AI MCP comparison](https://developer.konghq.com/context-mesh/) and [AI Gateway Kubernetes deployment](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/). The latter documents Kong Operator 2.3+/AI Gateway 2.0+ for Konnect-connected deployment. This does not select the on-prem control-plane Tech Preview. Preserve kongctl as the AI entity writer; do not apply the same resources from both Operator and kongctl.

See the [placement/image/writer contract](development/kubernetes-target.en.md) for ghcr and staged deployment conditions. The current-deployment figure below records the pre-migration state; the shared Docker Gateway does not prove deployment of the dedicated Kubernetes DP.

## Current deployment

[![Current deployment and registrations](assets/diagrams/current-deployment.png)](https://picketfence-labs.github.io/diagrams/9117547914a2/)

Separate Guide registration from its runtime and Conversion Listeners from Context Mesh-generated MCP. The overview below is the approved dedicated E2E design, not evidence of completed deployment.

## Actors and runtime boundaries

[![Adopted design overview. A2A and full observability remain in progress.](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

DP2 and DP1 share a central axis, with the independent Guides on either side. Connectivity is the focus: component boxes are sized to their content, leaving space for connections and labels. Insurance APIs and Weather are compact endpoints. Alloy separates its sources and collection/forwarding role into two rows. The lower MCP and API/MCP Source connections have space to read their direction and labels.

Select the image to open its interactive Archify diagram.

Read left to right from the user to the Chat UI conversation logic and domain Guides. Insurance Guide and Weather Guide are individual Agent components. Each receives A2A delegation and calls LLMs through DP2, and uses MCP through DP1. Both Gateways share a color; DP1/DP2 labels identify their responsibilities. Konnect is the SaaS management plane for configuration, generation, and cost analytics. The boundary is one Minikube cluster. Standard Gateway, dedicated AI Gateway, Chat UI, both Guides, generated MCP, APIs, and telemetry all run in Kubernetes. The user browser and Konnect/KongAI/Lakera remain outside.

Each Guide has its own A2A, LLM, and MCP connections. Grafana Alloy is a separate collector. Its source list names the UI, DP1, DP2, both Guides, MCP, and APIs. Each runtime emits protected logs and OTLP to Alloy, which forwards logs to Loki and spans to Tempo. Loki, Tempo, and Grafana share the storage-and-viewing box. Individual source-to-Alloy connections are omitted from this overview and shown in the observability detail diagram. The new collection path is planned for P3 implementation and acceptance. The A2A arrow includes the Gateway Agent proxy as a logical path; runtime destinations are fixed during deployment. Kong Operator and OTel Operator are separate controllers: Kong handles Konnect synchronization; OTel handles Python SDK injection.

## Existing and added components

| Component | Role and location | Status |
|---|---|---|
| Chat UI | Minikube `demo`, or a local Next.js server. The browser displays UI; the server calls LLM/MCP | Existing |
| Insurance Guide / Weather Guide | Separate Kubernetes Deployments with ghcr images; receive insurance/weather tasks over A2A | Registered; upstream runtimes and A2A integration pending |
| Standard Kong Gateway | Minikube `default`; MCP entry and regular MCP Proxy | Existing, plus a bounded Proxy check |
| Generated MCP servers | Konnect generates FastMCP code; a runner starts it with Code Mode | Existing Weather/Insurance; mixed server registered and read-only round trip verified |
| Weather API | Minikube `demo`; synthetic cities and temperatures | Existing |
| Insurance APIs | Minikube `insurance`; six business APIs | Existing |
| AI Gateway | Dedicated Kubernetes DP for conversation/Guide LLM calls, A2A forwarding, three guard stages, and model switching | Dedicated CP/DP deployed and connected; guards tested with real Plugins/stubs, while live Model integration remains pending |
| KongAI / Lakera | External model supply and guard evaluation | Live calls in the new design not accepted yet |
| Kong / OTel Operator | Minikube controllers for DP/MCP resources and selected SDK injection | Existing Kong; additional OTel installed |
| Observability | Bodies in Loki, spans in Tempo, linked in Grafana, collected by Alloy | Dedicated Alloy/Tempo foundation and isolated real MCP/API trace storage verified. [P3](testing/p3/README.en.md); full-hop integration pending |

## Tools and business data

[![The path joining API and remote MCP sources.](assets/diagrams/e2e-tool-path.png)](https://picketfence-labs.github.io/diagrams/7bc859f8b7c9/)

Select the image to open its interactive Archify diagram.

The existing UI connects directly to the Weather and Insurance MCP servers. The extension delegates from Chat UI conversation logic through the Gateway Agent entry to Insurance Guide and/or Weather Guide over A2A; the Guides use the mixed MCP server. Insurance is an OpenAPI-backed API source. Weather is a remote MCP source through a regular Gateway MCP Proxy. The registration check uses the Insurance Product API as its API-source control; integrating all six APIs is a later check.

The external MCP tools are `list_tools`, `search`, `get_schema`, and `execute`. The agent discovers API tools, checks their schemas, then calls and aggregates data inside the Code Mode sandbox. This does not create a Pod for each question. Use the source-prefixed tool names returned by discovery.

Standard Gateway 3.x and AI Gateway 2.x have different roles. Weather uses the regular `ai-mcp-proxy` plugin on standard Gateway. This does not imply that an AI Gateway MCP entity is a supported Context Mesh source.

## LLM protection and model switching

[![Apply Sanitizer before Lakera in both directions.](assets/diagrams/e2e-llm-guards.png)](https://picketfence-labs.github.io/diagrams/d4cf730f155e/)

Select the image to open its interactive Archify diagram.

Requests pass through input Sanitizer, Lakera, the output Sanitizer stage, then KongAI. Responses retrace the path, so output sanitization precedes Lakera. These are three logical Route stages, not necessarily three Gateway instances. The path adds two local hops but makes one real LLM call. Separating wrapper and Provider usage/cost still needs acceptance.

Buffered responses are the initial assurance target. Live classifier backends, live Lakera, incremental SSE, and protected sinks under rejection/failure still need validation. This LLM path does not by itself protect every A2A/MCP/API body.

Use Models labeled `labels.source=kongai`. The planned sequence is Gemini, then Claude Opus, then Gemini again. Keep the Agent endpoint, logical Model, code, environment, and image fixed; change only provider/target in the dedicated slice with kongctl. Check aliases, prices, quota, and tool/usage compatibility before running. Do not overwrite shared Models.

## Protocols and observation points

| Path | Communication | What to observe | Current status |
|---|---|---|---|
| Browser to Chat UI | HTTP and UI response stream | Conversation turn, progress, result, and errors | Existing; new delegation UX is pending |
| Chat UI conversation logic to Gateway Agent entry to Guide | A2A over HTTP(S) | Named target, Task, request/response, duration, and parent-linked spans | a2a registration only; Guide runtimes and integration pending |
| Insurance/Weather Guide to Context Mesh | MCP over HTTP | Meta-tools, protected arguments/results, and execution spans | Mixed MCP read-only round trip passed; Guide integration pending |
| Generated MCP to Insurance API / Weather MCP Proxy | HTTP API / remote MCP | API operations, MCP tools, status, results, and parent spans | Bounded Product health and Weather aggregate validation |
| Chat UI conversation logic and each Guide to AI Gateway to KongAI | OpenAI-compatible HTTP | Model/usage/cost, protected LLM bodies, and spans | Three-stage guard tested with buffered stubs; real Models and incremental SSE pending |
| Each runtime to telemetry | Protected logs and OTLP | Run/trace/request/agent links, missing data and truncation | Alloy→Loki/Tempo and isolated real MCP/API tested; permanent full-hop exporters pending |

Use A2A to delegate Agent tasks, MCP to discover and run tools, and HTTP APIs for business operations. The overview A2A arrow aggregates the Gateway proxy entry. The dedicated AI Gateway and Guide runtimes are fixed to Kubernetes. Verify images/digests, authentication, readiness, and parent-linked traces; registrations alone do not prove live communication.

## Demo UX and acceptance

- Users ask questions in one Chat UI, which delegates only to the required Guide. They do not switch URLs or protocols manually for insurance versus weather.
- The UI makes the delegation target, progress, answer, rejection, and failure understandable. Verify actual Tasks, not only Guide registrations.
- Link A2A/MCP/API/LLM activity to the same run, then verify body logs, traces with actual parents, and model usage/cost separately.
- Keep Agent-side connection contracts fixed during Gemini to Opus to Gemini switching. UI changes and additional Agents may support the demo; untested SSE or cross-hop protection remains pending.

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

The trace target is browser, Chat UI conversation logic, A2A entry, Insurance Guide and/or Weather Guide, MCP, API, plus each LLM call. The bounded evidence currently covers MCP to API and an OTLP sink, not the complete path or Tempo. Matching run IDs alone does not prove a single trace. Remove original PII and credentials before storage; retention and body limits will be fixed during implementation.

## Sources of truth and ownership

Application sources live in `chat-ui/` and the future Agent service. Runtime declarations live in `deploy/`. New AI entities are planned for kongctl declarations. The normal Source/Server procedure uses the administrator’s Konnect UI. The 12/3 P1 run created its dedicated Source/interface/mappings through the bounded bootstrap script and `config/context-mesh/p1-mixed.json`; the validation record distinguishes this API run from the normal UI procedure. Generated code goes to the Operator-managed runtime. Use one writer per resource. Keep concrete IDs, secrets, and environment receipts out of public documentation.

Continue with [Status](testing/STATUS.en.md), [Demo](DEMO.en.md), [Operations](testing/OPERATIONS.en.md), and [Testing](testing/README.en.md). The [Design Brief](development/design-brief.en.md), [ADRs](development/decisions/), and [E2E engineering entry](testing/p1/README.en.md) explain decisions and bounded probes.

