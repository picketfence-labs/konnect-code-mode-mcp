# konnect-code-mode-mcp

> 日本語: [README.md](README.md)

A local demo of Kong Konnect Context Mesh and Code Mode. An AI agent processes API data on the server and receives a small result. Try World Weather and Insurance from the browser-based Chat UI.

The Agent MCP End-to-End extension adds A2A delegation, LLM protection, cross-hop observability, and model switching. This guide distinguishes the existing direct-MCP demo from the adopted E2E design, which is still being implemented.

## Start here

| Your task | Read |
|---|---|
| Understand the system and runtime locations | [Architecture](docs/ARCHITECTURE.en.md) |
| Check available features, gaps, and versions | [Status](docs/testing/STATUS.en.md) |
| Present the demo and choose prompts | [Demo guide](docs/DEMO.en.md) |
| Set up, configure, stop, or resume | [Operations](docs/testing/OPERATIONS.en.md) |
| Check behavior and evidence | [Testing](docs/testing/README.en.md) and [verification procedure](docs/testing/INSTRUCTIONS.en.md) |

## Current system overview

[![Current deployment and Konnect registrations. Guide upstreams are not running; the mixed Context Mesh MCP is deployed.](docs/assets/diagrams/current-deployment.png)](https://picketfence-labs.github.io/diagrams/9117547914a2/)

Select the image to open its interactive Archify diagram.

In the target dedicated E2E path, the existing Chat UI server handles the conversation and delegates to Insurance Guide and/or Weather Guide over A2A according to the question. The overview above shows current registrations and runtime, distinct from the [adopted design](docs/ARCHITECTURE.en.md). The task agent uses API/MCP tools through Context Mesh and LLMs through AI Gateway. Konnect is the management plane; local runtimes centered on Minikube run the workloads. The existing Chat UI currently connects directly to two MCP servers without a separate task agent.

The target places standard Gateway 3.15, dedicated AI Gateway 2.3.3, Chat UI, and Insurance/Weather Guide in the same Minikube cluster. Custom Guide images use ghcr. See [why two Gateways and where they run](docs/ARCHITECTURE.en.md#two-gateways-and-kubernetes-placement). The existing shared Docker Gateway is the pre-migration environment.

## Registered names and roles

Konnect `local-ai-gateway` registers **Insurance Guide (demo)** and **Weather Guide (demo)** as A2A Agents. Both are domain-specific Guide registrations, separate from the UI conversational/orchestrator role. The earlier “Agent A” meant the Chat UI conversation/delegation logic; “Agent B” grouped two delegation targets, Insurance Guide and Weather Guide. This guide now uses their names. UI changes and additional Agents are allowed when needed; acceptance depends on the overall architecture, smooth UX, suitable protocols, observability, and a working demonstration.

The same Gateway registers **Insurance MCP** and **World Weather MCP** as `conversion-listener`. They convert HTTP APIs into MCP tools. They are separate from Minikube Context Mesh-generated MCP servers with four meta-tools. The Guide upstream applications are not running at this observation point. MCP/API definitions are now managed here; their shared transport Gateway and resource types remain unchanged. See [Architecture](docs/ARCHITECTURE.en.md) and [live checks](docs/testing/evidence/live-2026-12-03/README.en.md).

## Current environments and access

These are the local demo entry points verified on 2026-12-03. Substitute your own host, namespace, and Service names in another environment.

| Environment/feature | Entry/endpoint | Authentication/status |
|---|---|---|
| Konnect Console | [cloud.konghq.com](https://cloud.konghq.com/), US / `hashi-sandbox` | Organization SSO/user login. Context Mesh CP `context-mesh-demo`; shared AI Gateway `local-ai-gateway` |
| Konnect administration API | `https://us.api.konghq.com` | Administrative PAT, separate from execution Consumer keys |
| Chat UI | [localhost/chat-ui](http://localhost/chat-ui) | Local access; UI server holds model/MCP authentication |
| Local development UI | `http://localhost:3000/chat-ui` | Only while `npm run dev` runs |
| Grafana | [localhost/grafana](http://localhost/grafana), health `/grafana/api/health` | Legacy local anonymous Admin; not an external-sharing configuration |
| Context Mesh Weather MCP | `http://localhost/mcp/world-monthly-temperature` | Existing local MCP entry, four meta-tools |
| Context Mesh Insurance MCP | `http://localhost/mcp/kong-insurance` | Existing local MCP entry, four meta-tools |
| Context Mesh mixed MCP | `http://localhost/mcp/agent-mcp-e2e-p1-mixed` | Product API plus remote Weather MCP; registered and read-only round trip verified |
| Standard Gateway P1 MCP Proxy | `http://localhost/mcp/e2e-weather-proxy-canary` | Dedicated canary Route |
| AI Gateway (shared transport) | `https://localhost:17443` | Existing shared DP2.3.2; environment owner manages development certificate trust |
| Insurance Guide registration | `https://localhost:17443/workshop/agents/insurance` | A2A proxy; upstream Guide is not running |
| Weather Guide registration | `https://localhost:17443/workshop/agents/world-weather` | A2A proxy; upstream Guide is not running |
| Insurance Conversion MCP | `https://localhost:17443/workshop/mcp/insurance` | Key-auth/ACL, two tools |
| Weather Conversion MCP | `https://localhost:17443/workshop/mcp/world-weather` | Key-auth/ACL, two tools |
| Weather API | `http://localhost/mock-api`, health `/mock-api/health` | Local synthetic API |
| Insurance Product reads | `http://localhost/products` | Product reads through the local Gateway with Host header `host.docker.internal` |
| Insurance APIs inside Pods | `http://SERVICE.insurance.svc.cluster.local:8000` | SERVICE is `customer/product/application/policy/claim/simulation`; not directly browser-reachable |

### Authentication information

- Guide/Conversion MCP uses identity provider `codex-pro-key-auth` and header **`X-Local-Gateway-Key`**. The caller ACL is `codex-pro-clients`; MCP tools have an additional ACL.
- The environment owner supplies a key for an authorized existing Consumer. Pass it to server-side UI/Agent runtimes; never put values in README, Git, or browser bundles.
- Supply the Konnect administrative PAT from the existing secret store into the administration CLI environment. Do not use it as the runtime header key.
- URLs and registrations alone do not prove startup, authorization, or final E2E behavior. Select coverage from the [testing index](docs/testing/README.en.md).

## Existing use cases

| Scenario | Input and value | Details |
|---|---|---|
| World Weather | Calculate the top five March temperatures from a fixture of 100 cities and 12,000 records. Code Mode performs repeated API calls and aggregation | [Weather checks](docs/testing/scenarios/TEST_WORLD_WEATHER.en.md) |
| Insurance | Select tools from six APIs and 32 tools, join products, applications, policies, and claims, and calculate conversion or paid totals; also simulate a premium | [Insurance checks](docs/testing/scenarios/TEST_INSURANCE.en.md) |

The fixtures are synthetic. A March aggregation processes 1,000 records. The 12,000-record dataset does not prove that a measured baseline sent every record to an LLM. Some Insurance APIs can return individual records; the repository does not guarantee that every path suppresses raw data.

## Try the existing demo

1. Prepare Docker, Minikube, kubectl, Helm, and access to Konnect. For the local UI, also install Node.js 22 and npm.
2. Follow [Operations](docs/testing/OPERATIONS.en.md) to prepare the Gateway, Weather API, optional Insurance services, MCP definitions, and UI.
3. If the environment already exists, start with the health and MCP checks in the [verification procedure](docs/testing/INSTRUCTIONS.en.md).
4. Open `http://localhost/chat-ui`, or `http://localhost:3000/chat-ui` for the local development UI.
5. Run the prompts in the [demo guide](docs/DEMO.en.md) and check [results and logs](docs/testing/README.en.md).

Obtain model access and authentication from your environment owner. The new E2E design uses KongAI. External LLM calls may incur charges. Operations documents the commands, variables, and ownership boundaries.

## Repository map

| Path | Contents |
|---|---|
| `chat-ui/` | Next.js, Vercel AI SDK, and MCP clients; authentication and tool execution stay server-side |
| `mock-api/` | Weather API, OpenAPI, and deterministic fixtures |
| `deploy/` | Operator, APIs, UI, and legacy logging manifests and procedures |
| `docs/` | Architecture, status, demo, operations, tests, requirements, and ADRs |
| `docs/testing/p1/` | E2E feasibility checks and registration templates |
| `scripts/` and `tests/` | Baseline capture and bounded probes |
| `docs/assets/diagrams/` | Diagram JSON IR, HTML, and PNG |

For development decisions, read the [Design Brief](docs/development/design-brief.en.md) and [ADRs](docs/development/decisions/). [Code Mode research](docs/development/history/CODE_MODE.en.md) and [local isolation tests](docs/testing/code-mode/CODE_MODE_LOCAL_TEST.en.md) are dated technical references. [Status](docs/testing/STATUS.en.md) defines current availability and versions.

