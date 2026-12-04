# 0010. Place two data planes in one Kubernetes cluster

> 日本語: [0010-two-dataplanes-kubernetes.md](0010-two-dataplanes-kubernetes.md)

- Date: 2026-12-03
- Status: Accepted, explicitly approved by the user.
- Scope: Adopted Agent MCP End-to-End demo architecture; deployment and full E2E acceptance remain separate.

## Purpose and decision

Demonstrate A2A delegation from one Chat UI, API/MCP tools through Context Mesh, LLM protection, cost, body logs, and traces. Separate the Kong Gateway and standalone AI Gateway management models while retaining the verified Context Mesh deployment path.

| Component | Placement and role | Single writer |
|---|---|---|
| DP1: Kong Gateway3.15 | Existing Minikube default; Context Mesh MCP entry, Weather MCP Proxy, existing UI/API entry | Kong Operator |
| DP2: AI Gateway2.3.3 | Dedicated agent-mcp-e2e-demo; A2A entry and LLM protection/model switching/cost | Repo manifests for runtime; kongctl for AI entities/Policies/Models |
| Insurance/Weather Guides | Separate Deployments/Services in the dedicated namespace; custom ghcr images pinned by digest | Repo source/manifests |
| Generated Context Mesh MCP | Separate Pod from DP1; FastMCP/Code Mode with API and remote MCP Sources | Konnect generation and Kong Operator; no edits to generated app.py |
| UI/APIs/telemetry | Same Minikube; UI in demo, existing API namespaces and observability | Respective manifests/Helm; label/namespace-limited OTel Operator SDK injection |

Konnect, KongAI, and Lakera remain outside the cluster. Preserve the shared development Docker Gateway and unrelated routes. Three guard stages are logical Routes inside DP2, not three Gateways.

## Options and rationale

Adopt two DPs. Direct single-Gateway deployment has not passed equivalent management, generation, publication, and Code Mode acceptance on the selected versions. Consolidating on Gateway3.x AI plugins would change the 2.x entity/Policy/Model/Cost Management contract. A single external entry differs from one physical DP; unverified MCP fronting is not an implementation dependency.

This is a demo decision, not a claim that one DP is technically impossible or a universal product support statement. See public [Context Mesh documentation](https://developer.konghq.com/context-mesh/) and [AI Gateway Kubernetes deployment](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/).

## Changes and impact

Add dedicated DP2 and Guide Deployments/Services, ghcr builds, and digest management. Both DPs have separate management targets, endpoints, runtime credentials, and log/trace observation points. Use Service DNS between Pods; keep internal DNS and secrets out of the browser. Preserve the Agent connection contract and change DP2 provider/target through kongctl for model switching.

## Stages and acceptance

1. P2: Preserve existing resources; verify Operator/CRD and DP2 versions, diff, Secret references, readiness, and rollback.
2. P3: Connect protected bodies and OTLP from both DPs and applications to Loki/Tempo; verify missing data, truncation, and retention.
3. P4: Pin ghcr images, deploy Guides, and integrate Chat UI→DP2→Guide→DP1→Context Mesh→API/MCP over A2A/MCP/HTTP.
4. P5/P6: Meet real-guard/model transmission conditions and accept Gemini→Opus→Gemini, cost deduplication, actual-parent E2E traces, rejection/failure, and user rerun of the demo.

Architecture approval does not complete remaining G1 or later-stage acceptance. Existing shared-change, transmission, cost, and authentication conditions remain. See the [Kubernetes contract](../kubernetes-target.en.md) and [Status](../../testing/STATUS.en.md). Baseline Gateway3.15, AI Gateway2.3.3, Operator2.4.0/chart1.5.0; do not automatically adopt 3.16 or rapid examples.

## Rollback

Restore the preceding dedicated DP2/Guide images, manifests, and entity declarations while preserving DP1, old MCP/APIs/UI, and shared Docker routes. Accept new paths separately from retiring old registrations. Do not assume Helm rollback reverses CRD/storage changes.
