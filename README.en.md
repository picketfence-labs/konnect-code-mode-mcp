# konnect-code-mode-mcp

> 日本語: [README.md](README.md)

A local demo of Kong Konnect Context Mesh and Code Mode. An AI agent processes API data on the server and receives a small result. Try World Weather and Insurance from the browser-based Chat UI.

The Agent MCP End-to-End extension adds A2A delegation, LLM protection, cross-hop observability, and model switching. This guide distinguishes the existing direct-MCP demo from the adopted E2E design, which is still being implemented.

## Start here

| Your task | Read |
|---|---|
| Understand the system and runtime locations | [Architecture](docs/ARCHITECTURE.en.md) |
| Check available features, gaps, and versions | [Status](docs/STATUS.en.md) |
| Present the demo and choose prompts | [Demo guide](docs/DEMO.en.md) |
| Set up, configure, stop, or resume | [Operations](docs/OPERATIONS.en.md) |
| Check behavior and evidence | [Testing](docs/TESTING.en.md) and [verification procedure](INSTRUCTIONS.en.md) |

## Overall design

[![Adopted Agent MCP End-to-End design, not a completed deployment.](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

Select the image to open its interactive Archify diagram.

The conversational agent delegates work to a separate task agent over A2A. The task agent uses API/MCP tools through Context Mesh and LLMs through AI Gateway. Konnect is the management plane; local runtimes centered on Minikube run the workloads. The existing Chat UI currently connects directly to two MCP servers without a separate task agent.

## Existing use cases

| Scenario | Input and value | Details |
|---|---|---|
| World Weather | Calculate the top five March temperatures from a fixture of 100 cities and 12,000 records. Code Mode performs repeated API calls and aggregation | [Weather checks](TEST_WORLD_WEATHER.en.md) |
| Insurance | Select tools from six APIs and 32 tools, join products, applications, policies, and claims, and calculate conversion or paid totals; also simulate a premium | [Insurance checks](TEST_INSURANCE.en.md) |

The fixtures are synthetic. A March aggregation processes 1,000 records. The 12,000-record dataset does not prove that a measured baseline sent every record to an LLM. Some Insurance APIs can return individual records; the repository does not guarantee that every path suppresses raw data.

## Try the existing demo

1. Prepare Docker, Minikube, kubectl, Helm, and access to Konnect. For the local UI, also install Node.js 22 and npm.
2. Follow [Operations](docs/OPERATIONS.en.md) to prepare the Gateway, Weather API, optional Insurance services, MCP definitions, and UI.
3. If the environment already exists, start with the health and MCP checks in the [verification procedure](INSTRUCTIONS.en.md).
4. Open `http://localhost/chat-ui`, or `http://localhost:3000/chat-ui` for the local development UI.
5. Run the prompts in the [demo guide](docs/DEMO.en.md) and check [results and logs](docs/TESTING.en.md).

Obtain model access and authentication from your environment owner. The new E2E design uses KongAI. External LLM calls may incur charges. Operations documents the commands, variables, and ownership boundaries.

## Repository map

| Path | Contents |
|---|---|
| `chat-ui/` | Next.js, Vercel AI SDK, and MCP clients; authentication and tool execution stay server-side |
| `mock-api/` | Weather API, OpenAPI, and deterministic fixtures |
| `deploy/` | Operator, APIs, UI, and legacy logging manifests and procedures |
| `docs/` | Architecture, status, demo, operations, tests, requirements, and ADRs |
| `docs/e2e/` | E2E feasibility checks and registration templates |
| `scripts/` and `tests/` | Baseline capture and bounded probes |
| `assets/diagrams/` | Diagram JSON IR, HTML, and PNG |

For development decisions, read the [Design Brief](docs/design-brief.en.md) and [ADRs](docs/decisions/). [Code Mode research](CODE_MODE.en.md) and [local isolation tests](CODE_MODE_LOCAL_TEST.en.md) are dated technical references. [Status](docs/STATUS.en.md) defines current availability and versions.

