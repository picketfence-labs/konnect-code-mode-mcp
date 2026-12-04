# Setup, configuration, stop, and resume

> 日本語: [OPERATIONS.md](OPERATIONS.md)

Work from the repository root. These procedures cover the existing demo. There is no complete one-command E2E startup yet. Confirm the target and owner before applying changes to a cluster or shared resources.

The approved E2E architecture places DP1/DP2 in one Minikube cluster. Operator owns DP1; repo manifests own DP2 runtime; kongctl owns AI entities/Models. Check the [two-DP placement/writer contract](../development/kubernetes-target.en.md) before applying. Legacy reproduction procedures do not deploy dedicated DP2.

## Prerequisites and setup order

Prepare Docker, Minikube, kubectl, Helm, Konnect access, and required Gateway licensing/authentication. Running the UI locally also requires Node.js 22 and npm. The environment owner supplies the model endpoint, logical Model, and authentication method. Do not store credentials in the repository.

| Order | Authoritative procedure | Owner and check |
|---|---|---|
| 1 | [Kong Operator / Konnect](setup/kong-operator/README.en.md) | Cluster owner; DP Ready. A fixed legacy reproduction path, not proof of the planned upgrade |
| 2 | [Weather API](setup/local-runtime/README.en.md) | API owner; health reports 100 cities/12,000 records |
| 3 | [Insurance](setup/insurance/README.en.md) | Prepare six APIs and fixed OpenAPI only if needed |
| 4 | Konnect UI registration in the Operator procedure | Administrator registers Sources/Servers and checks status/tools |
| 5 | Local UI below, or [existing UI deployment](setup/local-runtime/README.en.md) | UI owner checks two MCP settings and the model connection |
| 6 | [Legacy logging](setup/observability/README.en.md) | Reproduce the old path; separate from Alloy/Tempo |
| 7 | [Verification](INSTRUCTIONS.en.md) | Health/MCP, Weather/Insurance, then logs |

## Check the cluster and entry points

```bash
kubectl config current-context
```

```bash
kubectl --context minikube get pods -n demo
```

```bash
kubectl --context minikube get pods -n default
```

Keep the verified context explicit in cluster commands. The Mac reaches the Gateway through `minikube tunnel`; Pods use Service DNS. The user completes interactive tunnel authentication.

| Caller | Destination | Purpose |
|---|---|---|
| Browser | `http://localhost/chat-ui` | Cluster-hosted UI |
| Browser | `http://localhost:3000/chat-ui` | Local development UI |
| Mac | `http://localhost/mcp/world-monthly-temperature`, `/mcp/kong-insurance` | MCP through the Gateway |
| Pod | `http://GATEWAY_SERVICE.default.svc.cluster.local/mcp/SERVER_NAME` | Internal MCP endpoint |
| Mac | `http://localhost:8088/health` | Direct Weather API under port-forward |

## Start the Chat UI locally

Prepare cluster APIs/MCP and the tunnel first. Run the following from `chat-ui/`, then set the owner-supplied values in `.env.local`. Do not overwrite an existing file.

```bash
(umask 077; cp -n .env.example .env.local)
```

```bash
npm ci
```

```bash
npm run dev
```

Open `http://localhost:3000/chat-ui` and try Weather/Insurance in new conversations. Package files and the lock define dependencies; this guide does not maintain a separate dependency lock.

## UI configuration contract

| Variable | Consumer and meaning |
|---|---|
| `MCP_WEATHER_URL`, `MCP_INSURANCE_URL` | Server-side MCP clients; use different URLs on the Mac and in Pods |
| `MCP_SERVER_URL` | Legacy Weather alias; prefer the separate names |
| `LLM_PROVIDER` | Server-side `openai-compatible` or existing `google` adapter |
| `OPENAI_COMPATIBLE_BASE_URL`, `OPENAI_COMPATIBLE_MODEL` | Chat Completions base URL and logical Model; SDK appends `/chat/completions` |
| `OPENAI_COMPATIBLE_API_KEY` | Secret for Bearer authentication |
| `OPENAI_COMPATIBLE_HEADERS_JSON` | Custom authentication/routing headers as a JSON object of strings |
| `OPENAI_COMPATIBLE_INCLUDE_USAGE` | Set `true` only when the upstream supports streamed usage |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Existing direct-Google adapter; separate from KongAI in the new E2E design |

These are server runtime values, not browser-public variables. Pod execution uses Deployment environment values and Secret references. `.env.local` is not automatically transferred into Pods. The Next.js `/chat-ui` basePath is a build-time setting.

## Separate stop, resume, reset, and removal

| Action | Effect |
|---|---|
| Ctrl-C in local `npm run dev` | Stops only the development UI; cluster remains |
| Ctrl-C in port-forward/tunnel | Closes that Mac access path; Pods remain |
| Start a new conversation | Separates conversation state; does not reset API seeds or Gateway configuration |
| Restart a selected Insurance API | Resets in-memory changes to its seed; confirm the target and owner first |
| Stop/resume a profile or Deployment | The cluster owner handles effects on shared workloads |
| Delete a Source/Server, CRD, Secret, or PVC | Removal is separate from stopping; each owner identifies shared dependencies |

On resume, verify the same profile/context and existing resources. Restart only needed tunnel, port-forward, and UI processes, then run [verification](INSTRUCTIONS.en.md). Do not replay all bootstrap commands against an existing environment. E2E-specific stop/rollback procedures will be added with implementation acceptance.

## Common troubleshooting paths

For MCP connection failures, check Mac-versus-Pod URLs, the tunnel, Gateway Routes, then server status. If `search` returns nothing, use English tool names/descriptions or return to `list_tools`. Distinguish Weather `results` from Insurance `items`. See [sandbox troubleshooting](code-mode/CODE_MODE_LOCAL_TEST.en.md) and [Insurance notes](setup/insurance/README.en.md) for runtime-specific limits.

