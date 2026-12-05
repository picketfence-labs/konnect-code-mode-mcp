# Prepare the Guide A2A compatibility canary

> 日本語: [README.md](README.md)

This P4 entry verifies the communication contract before deploying Insurance Guide and Weather Guide as separate runtimes. Deployed Guides remain **protocol canaries** with no LLM, MCP or business API calls. Source0.2.0 adds an [explicit model/MCP runtime](model-runtime.en.md), verified with20 local fixture contracts in the Node22 image. The existing Chat UI still uses its previous path.

## Verified and pending

| Component | Current state |
|---|---|
| SDK/HTTP host | `@a2a-js/sdk`1.3.0, Express5.3.0; nine contracts passed on a nonroot Node22.23.5 image |
| Communication | A2A0.3/1.0 Cards, buffered JSON-RPC, streaming working→artifact→completed, fixed errors and0.3 task cancellation |
| Shared image, two roles | `services/guide-agent/`; separate Deployments/Services selected by `GUIDE_ROLE` |
| Konnect declaration | User-approved saved plan applied on December5: two creates, zero updates/deletes. Both Agents read back; post-apply plan has zero changes |
| Kubernetes | Protocol-only canaries run from Minikube cache. Two Deployments/ClusterIP Services are Ready, UID10001/live image IDs match. Final Guide ghcr delivery remains pending |
| Full Agent behavior | Guide LLM/MCP source has20 fixture contracts; UI source has bounded integration proof. Real Provider/business execution, deployed activation, guards/full-hop exporters and switching remain pending |

The existing Chat UI handles conversation; the two Guides are A2A delegates. Names match the [architecture](../../ARCHITECTURE.en.md).

## Source and inputs

- `services/guide-agent/src/guide-app.mjs`: SDK Card/JSON-RPC/Task host with an injected business function.
- `src/main.mjs`: `AGENT_MODE=canary` accepts only `canary`/`health`. Explicit `live` requires the [separate configuration contract](model-runtime.en.md) and is not deployed. It never silently falls back to a real model.
- `GUIDE_ROLE`: `insurance` or `weather`. `AGENT_PUBLIC_BASE_URL` advertises the Gateway-side base URL and rejects credentials, queries and fragments.
- Expose both the canonical Card and legacy `/.well-known/agent.json`; explicit compatibility translates internal1.0 types and0.3 wire shapes.
- Runtime uses internal HTTP8000, UID10001, a read-only root and no ServiceAccount token. Caller/model authentication belongs to a later preview; management PATs never enter Pods.
- Initial canary ingress is internal, with Konnect payload logging disabled. This plan contains no new Models, Providers, Policies or credentials.

## Recheck the local contract

Use the pinned lock in `services/guide-agent/`. Do not forward management PATs or real provider environment variables to tests.

```bash
npm ci --ignore-scripts --omit=optional --no-audit --no-fund
```

```bash
npm test
```

Run the plan guard from the repo root:

```bash
python3 -B -m unittest discover -s tests/e2e/p4 -p 'test_*.py'
```

Nine A2A HTTP contracts plus eleven model/MCP contracts (twenty total), separate entrypoint mode/two-role smoke checks, and seven Python tests cover shared parents, updates, other namespaces, new authentication/raw payload logging, duplicates and Model-resource intrusion. Record host Node23.6.1 separately from target-image Node22.23.5 results.

## Preview registration

Use existing Konnect management authentication without printing secrets. Load only `config/konnect/e2e-ai-gateway.yaml` and `e2e-guide-agents.yaml`. Choose a new private output directory outside Git.

```bash
python3 scripts/e2e_p4_agent_plan.py --output-dir /private/tmp/e2e-agent-plan-01
```

The helper reads dedicated Gateway ownership and validates each change's namespace, parent/protecting parent, type/name, upstream/Route and payload logging. Only creates for `e2e-insurance-guide` and `e2e-weather-guide` are accepted. Apply the same saved plan only after conversation confirmation.

This preview leaves the shared `local-ai-gateway` Guides, Conversion Listeners and unrelated Codex/Claude paths unchanged. A statistics field was absent from the initial plan despite appearing in schema; it was removed from the declaration rather than treated as enabled.

## Bounded cache canary

Preserve the final Guide ghcr digest contract. This protocol fixture has no LLM/MCP/API behavior, so its content-derived tag was loaded into existing Minikube. This exception avoids making registry authentication/publication a prerequisite for a short test; use `imagePullPolicy=Never` and verify the live config ID. A registry manifest digest and image config ID are different.

```bash
python3 scripts/e2e_p4_guides_render.py --image agent-mcp-e2e-guide:p4-canary-SHORT_CONFIG_ID --local-image-id sha256:IMAGE_CONFIG_ID --output /private/tmp/e2e-guides-cache-01.json
```

Replace placeholders with measured IDs. After server dry-run, only four dedicated resources were applied. Both role Cards and four direct0.3/1.0 calls passed. The final fixture also passed ten buffered/incremental-stream/cancel cases. The canary waits250ms with cancellation support to measure progress arriving before results. See [results](../evidence/p4-2026-12-04/README.en.md). The user-approved plan registered both Agents on December5. The same ten cases then passed through actual AI Gateway2.3.3: both Cards, A2A0.3/1.0 buffered/incremental streams and0.3 cancellation. Progress arrived in4–9ms; artifacts in254–260ms. The [results](../evidence/p4-2026-12-04/README.en.md) preserve the initial Card-check failure separately from the later success.

## Prepare the image and runtime

Limit Docker context to the new Guide directory. Use the pinned Node22 digest, ignore-scripts npm ci and UID10001. Forward no management/provider authentication values into builds.

```bash
docker build --tag agent-mcp-e2e-guide:p4-canary services/guide-agent
```

After publishing to ghcr, render with its returned **manifest digest**. Never substitute the local image config ID. Replace `VERIFIED_DIGEST` below with the verified value.

```bash
python3 scripts/e2e_p4_guides_render.py --image ghcr.io/picketfence-labs/konnect-code-mode-mcp-guide@sha256:VERIFIED_DIGEST --output /private/tmp/e2e-guides-01.json
```

Before deployment, check ownership/absence for all four resources, image pull access and server dry-run. Preserve existing namespaces and shared Gateways. After deployment, verify Ready Pods, both Cards, buffered/stream/cancel behavior and the wire through actual AI Gateway2.3.3. SDK-only success does not prove Gateway compatibility.

## Verify UI A2A delegation

The UI source selects Guide delegation with `CHAT_EXECUTION_MODE=a2a`. Default `direct-mcp` and the deployed UI keep their existing path. A2A mode requires `LLM_PROVIDER=openai-compatible`; it never falls back to direct Google. The conversational model receives only `insurance_guide` and `weather_guide`. Guide MCP/business execution remains later work.

Set `A2A_GATEWAY_BASE_URL` to the approved dedicated Gateway scheme/host/port reachable from the UI server. The client appends `/e2e/agents/{role}/a2a/jsonrpc`. Supply `A2A_HEADERS_JSON` through a server-side Secret reference. Neither destinations nor credentials come from model arguments or reach the browser. The conversational model uses the existing fixed `OPENAI_COMPATIBLE_*` endpoint/logical Model. No live Model/credential was deployed in this revision.

In A2A mode, AI SDK7.0.92's standard `simulateStreamingMiddleware` keeps model upstream traffic as buffered JSON while preserving UI SSE and incremental Guide progress. Model text reaches the UI after the complete response arrives. Both Guide paths passed with a model fixture that rejects streaming requests. Real three-stage guard/Provider acceptance remains separate.

The client uses Gateway-tested A2A0.3 JSON-RPC/SSE. AI SDK preliminary tool results display Guide names, progress and completion in the same screen. Stop, timeout and incomplete streams send `tasks/cancel` for the received Task ID and verify remote `canceled`. Unconfirmed cancellation is not success. Aborting before receiving a Task ID cannot prove remote cancellation. The client has a120-second timeout,256KiB stream/64KiB result limits, rejects redirects and exposes fixed errors instead of raw bodies/URLs. The conversational loop has at most four steps and zero model retries.

Run `npm test` and the type check in `chat-ui/`. Six new client contracts plus two existing contracts cover the source. The initial buffered-event-after-abort failure is a regression case.

```bash
npm test
```

```bash
./node_modules/.bin/tsc --noEmit --incremental false
```

Before the Gateway smoke test, confirm both deployed Guides **still use protocol-canary mode** and open a loopback19000 port-forward to the dedicated Gateway. Build with `npm run build` in `chat-ui/`, then run this command from the repo root. The harness copies static/public assets into standalone output, starts a deterministic local model fixture and isolated UI, delegates to both Guides, then stops its processes. It passes no inherited credentials or source `.env.local` to runtime. Add `--serve` to keep the fixture UI for browser inspection; Ctrl-C stops it.

```bash
node tests/e2e/p4/ui-canary-smoke.mjs --gateway-base-url=http://127.0.0.1:19000
```

December5: both UI→local model fixture→actual Gateway→Guide canary paths passed with four fixture-model requests and zero real Provider/business calls. The client-only Gateway probe also passed four progress/result/remote-cancel cases across both Guides. Real KongAI, Guide MCP/business execution, deployed-UI activation, full-hop body/parent-trace capture, guards, costs and switching remain unaccepted.

## Stop and continue

Stop only the two dedicated canary Deployments. Preserve the namespace, shared Operators and existing UI/APIs. Removing Agent registrations is separate from stopping runtime and needs ownership/preview checks. Task state is in memory and is lost on Pod replacement.

Real KongAI/guard calls remain zero. Model supply stays `source=kongai`, starting with Gemini and switching the same logical Model to Opus with kongctl. Model/Provider/auth/guard and real transmission costs need their own concrete preview before activation.

First-party sources: [SDK1.3.0 compatibility](https://github.com/a2aproject/a2a-js/blob/v1.3.0/docs/compatibility-v0_3.md), [official server example](https://github.com/a2aproject/a2a-js/blob/v1.3.0/src/samples/agents/compat-v1-server/index.ts). Return to [P3 telemetry](../p3/README.en.md) or [Testing](../README.en.md).
