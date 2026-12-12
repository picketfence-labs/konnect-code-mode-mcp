# P4 direct and Gateway-transit protocol-canary results

> 日本語: [README.md](README.md)

These results fix the A2A contract for two Guides. They do not prove model responses. Return to the [P4 procedure](../../p4/README.en.md).

| Perspective | Result/state | Evidence |
|---|---|---|
| SDK0.3/1.0 compatibility |9/9: Cards/legacy alias, buffered tasks, ordered working→artifact→completed streams, fixed errors and legacy cancellation | `services/guide-agent/test/a2a-contract.test.mjs`, passed on target Node22 image |
| Runtime entrypoint | Missing mode exits1. Both roles passed health and fixed A2A canary responses | `tests/e2e/p4/runtime-smoke.mjs`, [runtime summary](canary-runtime.json) |
| Direct Kubernetes communication | Role Cards/four0.3/1.0 calls, then ten final buffered/incremental-stream/cancel cases with measured progress lead time | [Initial four](direct-probe-01.json), [final ten](cluster-direct-01.json) |
| Deployment/image | Two Deployments/ClusterIP Services in the existing namespace; Ready, UID10001, matching live config IDs and zero declarative drift | [Runtime summary](canary-runtime.json); environment-specific receipts remain private |
| Declarative boundary |7 tests reject other namespaces/parents/updates, auth/proxy/raw logging, duplicates/Model intrusion, mutable tags and mismatched content IDs | `tests/e2e/p4/` |
| Two Konnect Agents | User-approved apply on December5:2 creates,0 failures. Both read back; post-apply plan has zero changes | [Apply summary](agent-apply-receipt.json), [original plan](agent-plan-receipt.json); full plan/live IDs remain private |
| AI Gateway2.3.3 transit | Both Cards and ten buffered/incremental-stream/cancel cases passed. Working4–9ms; artifacts254–260ms | [Initial failure](gateway-probe-20261205-01.json), [ten passing cases](gateway-probe-20261205-02.json) |

The image uses Node22.23.5, SDK1.3.0, Express5.3.0 and arm64. For this protocol fixture only, load a content-derived tag into Minikube cache with Never pull. Final Guide ghcr digest delivery is not complete. Distinguish registry manifest digests from image config IDs.

LLM/Lakera/MCP/business API calls:0. Gateway Card retrieval, JSON-RPC, incremental SSE and0.3 cancellation were measured after registration. The initial Card check failed because name was absent; a later run passed all ten cases. The initial response body was not saved, so configuration propagation is not a proven cause. Full Card-field rewriting is not exhaustively verified. Keep SDK, direct and Gateway results separate. The old UI path, Model/Provider/auth/guard and full-hop exporters remain unintegrated.

JSON here contains pass/fail, role and fixed public artifact identifiers. It includes no credentials, management CP IDs, environment dumps or real records.

## UI A2A mode (additional December5 validation)

Add explicit A2A mode, Guide/progress/completion labels and a stop action to the existing UI. Six new client contracts plus two existing contracts, type checking and production build passed. Four client cases through the actual Gateway and both isolated UI→local model fixture→actual Gateway→Guide canary paths passed. That smoke used four local fixture-model requests and zero real Provider/business calls. Additional browser requests are separate from those four.

The initial client abort probe failed because an already-buffered event was processed after abort. Signal checks before/after reads fixed it; the same four live Gateway cases and a dedicated regression test passed. Raw transport bodies/URLs become fixed errors. See [checks and limits](ui-a2a-validation-20261205.json) and [reproduction](../../p4/README.en.md).

The final Insurance browser run showed the Guide name, A2A, working→completed and final response, with zero console errors. This screenshot shows fixed canary output, not real insurance aggregation or model inference. Dedicated UI/model fixtures and the19000 forward were stopped; normal localhost/chat-ui still returned200. No deployed-UI mode or image was changed.

![Insurance Guide canary through a local model fixture and actual Gateway](ui-a2a-fixture-20261205.png)

## Guide model/MCP runtime source

Source0.2.0 adds explicit runtime mode. Twenty contracts (nine existing plus eleven new) passed on host and pinned Node22.23.5/UID10001/read-only root/network none. A2A→model fixture→MCP fixture→artifact and A2A cancellation during model execution/session close passed. Deployed canaries, new authentication, real KongAI and business APIs remain unchanged/unexecuted. See [contract and limits](../../p4/model-runtime.en.md) and [validation receipt](guide-runtime-20261205.json).

## Buffered UI model upstream

The standard middleware keeps LLM upstream traffic as buffered JSON and UI/Guide progress as SSE. Both actual Gateway/Guide canary paths passed progress→completion→final text with a deterministic model fixture that rejects streaming requests. Four fixture-model requests, zero real Provider/business calls and zero Source changes. Types/build passed; temporary processes/19000 stopped; normal UI returned200. See [receipt](ui-buffered-upstream-20261205.json). This is not real three-stage guard/Provider acceptance.

## Dedicated Source activation and real SDK roundtrip

After user approval, five mappings/six controls were created/read back. Verified dedicated catalog21, fifteen blocked schemas, seventeen generated API functions/zero mutations, legacy Insurance32, four meta-tools on both legacy MCPs and old API100 cities/12000 records. Product health/Weather10/11.09°C matched goldens. Local new Guide/A2A hosts with model fixtures also returned actual MCP results as artifacts, three fixture-model requests per role. Real Provider/Lakera/mutating API calls:0. See [Source result](source-activation-20261205.json), [SDK result](guide-real-source-20261205.json) and [reproduction](../../p4/README.en.md#verify-read-only-sources-and-actual-mcp).

## Guide trace propagation

The source adds OpenTelemetry API1.9.0 propagation and Guide/MCP client spans. All24 contracts (20 existing plus four tracing contracts) passed on the host and pinned Node22.23.5 with UID10001, read-only root and no external network. Two concurrent A2A requests retain separate real SDK parents, model headers/MCP `_meta`, metadata/credentials, dropped baggage and ended error spans. Questions, results and exception bodies are not recorded in spans. See [configuration and limits](../../p4/model-runtime.en.md#verify-guide-trace-propagation) and [receipt](guide-trace-20261205.json).

Models/MCP are local fixtures and the exporter is in memory. Permanent SDK bootstrap/Pod injection, actual Context Mesh/Gateway/UI full-hop traces, Tempo export and protected body acceptance remain pending. The receipt separates the initial sandbox loopback denial, missing cached base image and test-SDK constructor mismatch from the final24 passing contracts.

## UI trace context

Both UI model/A2A paths propagate the current SDK context and metrics include valid IDs. All11 contracts (eight existing plus three new) passed on the host and pinned Node22.23.5 with UID10001, read-only root and no external network. Concurrent contexts remain separate, credentials/headers are preserved, baggage is dropped and an uninitialized API invents no identity. Type checking and an isolated production build passed. See the [receipt](ui-trace-context-20261205.json) and [configuration/limits](../../p4/model-runtime.en.md#propagate-ui-context-to-a2a-and-model-calls). Real Provider traffic, permanent UI/SDK activation and full-hop/Tempo acceptance remain pending.
