# Kubernetes target and image contract

> 日本語: [kubernetes-target.md](kubernetes-target.md)

The user's 2026-12-03 instruction fixes the dedicated AI Gateway and domain Agent target to Minikube. This is the P2/P4 deployment contract. Dedicated AI Gateway control plane and data plane deployment and connection were verified on December 4. Guide images and Pods remain uncreated. See [Status](../testing/STATUS.en.md) and [Architecture](../ARCHITECTURE.en.md#two-gateways-and-kubernetes-placement).

The user approved the two-DP topology on 2026-12-03: standard Gateway3.15 is DP1; dedicated AI Gateway2.3.3 is DP2. Both Guides use separate Deployments/Services in the same cluster and custom ghcr images pinned by digest. See the [decision and impact](decisions/0010-two-dataplanes-kubernetes.en.md). Approval does not prove deployment or runtime acceptance.

## Placement and writers

| Target | Namespace / Kubernetes resource | Image and writer |
|---|---|---|
| Standard Gateway 3.15 | Existing `default` / Operator-managed DataPlane and Service | Official Kong Gateway image; existing Kong Operator is the runtime writer |
| Dedicated AI Gateway 2.3.3 | `agent-mcp-e2e-demo` / Deployment and ClusterIP Service | Official `kong/kong-ai-gateway:2.3.3`, pinned to the P1-tested digest. Repo owns runtime manifests; kongctl owns AI entities/Policies/Models |
| Insurance Guide | `agent-mcp-e2e-demo` / separate Deployment and ClusterIP Service | Repo-owned custom source; ghcr image pinned after build/push |
| Weather Guide | Same namespace, separate Deployment/Service from Insurance | Same image contract; keep Pod selectors separate |
| Chat UI | Existing `demo` / chat-ui Deployment | Build the A2A-enabled version from current 0.4.0; ghcr is available for custom images |
| Generated Context Mesh MCP | Existing `default` / Kong Operator-generated workloads | Do not edit generated app.py or runner; constrain SDK injection by label/namespace |
| Business APIs and telemetry | Existing `insurance`/`demo`/`observability` plus dedicated additions | Preserve existing resources and their manifest/Helm writers |

Kubernetes placement does not transfer every resource to Kong Operator. Do not reconcile the same AI entities with both kongctl and Operator AI controllers. The official AIGatewayDataPlane workflow proves Kubernetes support; it does not automatically replace this repo's existing writers.

## ghcr image supply

- Publish custom Insurance/Weather Guide images to ghcr. Proposed names are `ghcr.io/picketfence-labs/konnect-code-mode-mcp-insurance-guide` and `ghcr.io/picketfence-labs/konnect-code-mode-mcp-weather-guide`. These are naming plans, not currently pullable finished images.
- Link build tags to source commits and deploy verified digests. Do not substitute `latest` for a tested version.
- Do not mirror official Kong Gateway images to ghcr without authorization. The ghcr choice applies to custom Agent/UI images.
- Check package visibility and existing push/pull access during implementation. Keep secrets out of Git, README, build contexts, and browser bundles. Supply runtime credentials through Kubernetes Secret references.

## Paths and staged deployment

1. P2: Preview existing Minikube/Operator/CRD scope, versions, and rollback; prepare the dedicated AI Gateway Deployment/Service in Kubernetes. Do not relocate the shared Docker Gateway or unrelated Codex/Claude routes.
2. P3: Collect log/OTLP from both Gateways, UI, Guides, and MCP/APIs. Constrain labels/namespaces and verify protection, missing data, truncation, and retention.
3. P4: Implement both Guide runtimes, build/push to ghcr, and pin digests in Deployments. Verify readiness/health before integrating Chat UI, dedicated Gateway A2A entry, Guide, standard Gateway, Context Mesh, and API/MCP.
4. P5: Accept real KongAI/classifier/Lakera calls and Gemini to Opus to Gemini after transmission/cost conditions are met. Do not double-count provider cost at wrapper stages.
5. P6: Demonstrate one Chat UI for requests, target, progress, results, and rejection/failure; inspect bodies, actual-parent traces, and cost for the same run. Verify stop/resume and dedicated-resource rollback.

Use Service DNS for Kubernetes A2A/LLM/MCP/API traffic; localhost inside a Pod does not address another workload. Three guard hops are logical stages within one AI Gateway, not a requirement for three Gateways. Browsers use the standard Gateway UI entry, not Pod Service DNS.

## Product support and unverified scope

Context Mesh deploys to Kong Gateway control planes with Kong Operator. See [official Context Mesh constraints](https://developer.konghq.com/context-mesh/) for the difference from AI Gateway 2.x AI MCP Servers and Code Mode. The [official Kubernetes deployment](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/) documents Konnect-connected AI Gateway support; this plan does not switch to an on-prem control plane.

A single DP could use AI plugins on standard Gateway 3.x, but equivalence to this demo's 2.x entities/Policies/models/Cost Management is unverified. Retain the user's 2.3 series requirement and put both DPs in one cluster. Verify the standard Gateway3.15, AI Gateway2.3.3, and Operator2.4.0/chart1.5.0 candidates by compatibility, image, and CRD. Do not automatically adopt 3.16 or rapid versions from examples.
