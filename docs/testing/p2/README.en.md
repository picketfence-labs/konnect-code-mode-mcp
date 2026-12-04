# P2: Preview and accept the Kong Operator upgrade

> 日本語: [README.md](README.md)

On December 4, 2026, explicit G2 confirmation authorized the recorded upgrade to Kong Operator2.4.0 with chart1.5.0 and ko-crds1.3.0. Revision7 is deployed and the regressions below passed. Other environments still require review of their own shared changes. AI Gateway and Agent deployment remain separate work.

## Recorded regression results

- Operator and existing Gateway/MCP/API/UI workloads are Ready; Gateway3.15 and the original runner versions remain unchanged.
- UI GET returns200; Weather health reports100 cities/12000 records. Both old MCP servers expose4 meta-tools. Mixed MCP Product health and Weather10 records/mean11.09 C match the fixture. LLM/Lakera calls:0.
- Pod replacement during reconciliation disconnected the diagnostic port-forward. Reconnecting it to the same Service restored the regression path. Normal Tunnel listeners on80/443 require a separate check.
- Four raw rerender differences are PEM whitespace in caBundle fields. Ordered certificate DER hashes match, leaving zero semantic differences. Old-served-version conversion GET and a non-persistent GatewayClass server dry-run passed. Secret bodies are not published.
- P1 SDK injection is limited canary evidence; persistent instrumentation for all MCP workloads is not complete.

## Changes and impact

Keep the existing release, Deployment and Services. Pin the official image by digest and retain the MCP feature gate and Konnect controller. Disable installation of Gateway API CRDs from this chart because their existing writer remains responsible for them.

The target-cluster server dry-run renders121 objects, compared with98 in the current release. It includes90 Kong CRDs:73 existing and17 new, plus7 ValidatingAdmissionPolicies and7 bindings. It removes no existing resource or stored version. RBAC and conversion/validation webhooks are shared infrastructure changes.

The verified environment is Kubernetes1.35.1/arm64. Official Operator2.4.0 and AI Gateway2.3.3 images publish arm64 and amd64 manifests. Image availability does not prove runtime acceptance.

## Preview

Run from the repository root. These commands do not update the cluster. Server dry-run output contains Secrets: inspect it privately and do not publish raw output.

```bash
helm pull kong/kong-operator --version 1.5.0 --destination /private/tmp
```

Verified chart SHA-256: `0ea4d14451709e07df83b70ae3381b2493d706b21f926449900eea3b0fa8204d`. Verify downloaded bytes before use.

```bash
helm upgrade kong-operator /private/tmp/kong-operator-1.5.0.tgz   --kube-context minikube -n kong-system   --reset-then-reuse-values -f deploy/kong-operator/values-2.4.0.yaml   --dry-run=server --timeout 2m
```

Helm3.14.3 supports `--reset-then-reuse-values`. Check the release/context, current values and ownership, stored CRD versions, certificate lookup, resource additions/removals, RBAC and webhooks. Dry-run success does not replace user confirmation or runtime regression.

## Apply after G2 and verify

Only after confirmation, use the same arguments without `--dry-run=server` and add `--wait --timeout 5m`. Do not delete or recreate all CRDs or namespaces.

1. Privately retain the previous revision, CRD specs/storedVersions, controller image/arguments and workload status. Do not publish Secret, token or private-key material.
2. Confirm reuse of existing CA/Secrets and unchanged Gateway API CRD ownership.
3. Check Operator rollout and readiness of the existing DataPlane/MCP workloads.
4. Recheck Weather health with100 cities/12000 temperatures, initialize/tools-list with4 meta-tools for both original MCP servers, mixed-MCP Product health/Weather aggregation, and Chat UI GET.
5. Do not call LLM/Lakera before provider-transmission and cost limits are agreed. Save results and remaining drift.

## Backout limits

Use the observed previous revision. The recorded environment is at revision6; do not hard-code this for another deployment or a later run.

```bash
helm rollback kong-operator PREVIOUS_REVISION   --kube-context minikube -n kong-system --wait --timeout 5m
```

Helm rollback restores controller/configuration; it does not guarantee CRD deletion or reverse migration of stored objects. Retain new CRDs. Restore existing CRDs only as a separate operation after checking stored versions and object compatibility. Stop before application if a stored version is dropped, ownership conflicts, unexpected deletion or an unrecoverable change is found. Recheck Operator, old MCP/API and UI after backout.

## Later stages

Dedicated AI Gateway2.3.3 Konnect/Kubernetes resources, both Guides, Alloy/Tempo and live KongAI/guard acceptance remain separate. See [status](../STATUS.en.md), [deployment contract](../../development/kubernetes-target.en.md), and [testing index](../README.en.md).

- [Dedicated AI Gateway preview and connection checks](ai-gateway.en.md)
