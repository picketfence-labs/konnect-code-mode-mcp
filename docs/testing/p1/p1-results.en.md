# P1 measurements and architecture decisions (2026-12-01)

> Japanese (authoritative): [p1-results.md](p1-results.md)

> Read [Status](../STATUS.en.md) for the latest availability summary. Sections below preserve the date of each probe; older pending statements are not the current status.

After local feasibility checks, the adopted architecture ran in cluster canaries on December 2. Admission injection, actual generated MCP→API→OTLP parent continuity, and standard Weather Proxy passed. Konnect Source registration remains; G1 is not accepted.
No demo KongAI inference or Lakera SaaS calls ran. Original Deployments/Services were not directly modified; four dedicated Proxy CRs were added to the shared standard control plane. See the recovery and added-Operator record below.

On December 2, the user accepted the recommended architecture and authorized bounded canaries. Treat pending-decision wording below as history before that answer; continue P1 with the added Operator, standard MCP Proxy, and three-stage guard. Keep G1 open until actual validation passes.

## What the probes established

| Question | Measurement | Still unproved |
|---|---|---|
| D1 API/MCP Sources | Standard Gateway3.15.0.1 ai-mcp-proxy with the FastMCPProxy/mount/CodeMode composition used by the Context Mesh generated fixture called API and remote MCP. Tokyo/17.2 matched direct access | Actual Konnect Source/MCP Server registration, support boundary, real Weather/Insurance aggregates |
| D2 Sanitizer before Lakera | Actual AI Gateway2.3.3 plugins against local protocol stubs; 25 cases compare defaults, access ordering, and a three-stage chain. All eight chain acceptance cases met status, reachability, PII, and order expectations | Konnect AI Policy declarations, real classifiers, protected sinks, streaming, three-hop cost attribution |
| D3 MCP/API trace | Two runs each with FastMCP3.3.1/OTel1.42.1 and FastMCP3.4.11/OTel1.45.1 linked _meta→MCP→requests client→API server in one trace with actual parents. Header-only controls did not retain the requested trace | Admission injection, Alpine/musl image compatibility, OTLP/Tempo, Agent/A2A/LLM coverage |

See summary.json (`docs/testing/evidence/e2e-p1-2026-12-01/summary.json`, local receipt),
D1 (`docs/testing/evidence/e2e-p1-2026-12-01/sources-gateway315-01.json`, local receipt),
D2 (`docs/testing/evidence/e2e-p1-2026-12-01/gateway-probe-06.json`, local receipt),
Weather trace (`docs/testing/evidence/e2e-p1-2026-12-01/trace-weather-01.json`, local receipt), and
Insurance runtime trace (`docs/testing/evidence/e2e-p1-2026-12-01/trace-insurance-01.json`, local receipt).
The Insurance trace tests its runtime version, not the real Insurance API.
Cleanup receipts and owner-label queries both confirmed zero remaining probe containers/networks.

## Recommended architecture and impact

| Change | Recommendation and reason | Impact and next acceptance |
|---|---|---|
| Weather Proxy | Use a standard Gateway3.15 MCP Proxy as the remote Source candidate, rather than an AI Gateway MCP entity. The mixed runtime path worked | This does not waive Source restrictions. Preview dedicated Source/MCP Server names and Proxy routes, then close actual registration and one Tool round trip in remaining P1 work |
| PII and Lakera | Split input Sanitizer, Lakera, and output Sanitizer into three logical stages in the dedicated AI Gateway. The input boundary is outermost; the output boundary is innermost | One LLM upstream call, three local Gateway hops. Accept added latency and verify usage/cost deduplication. Separate guard-stage pricing and attribution; prove real-provider cost is counted once. Keep the Agent entry point fixed and switch KongAI only at the provider stage |
| Generated MCP SDK startup | Consider label-scoped Python injection through OpenTelemetry Operator, preserving generated app.py and existing runners | Adds shared CRDs/RBAC/webhooks. The fixed chart is rendered but not installed. After the decision, validate new-scenario MCP/API canaries without restarting old Weather/Insurance Pods |

Access ordering changed INPUT but left Lakera first on OUTPUT. Do not use Policy array order or undocumented ordering fields.
The three-stage proposal starts buffered and does not promise equivalent live SSE behavior.
These are not implementation-completion or final acceptance results.

## Concrete additional-Operator preview

See the preview inventory (`docs/testing/evidence/e2e-p1-2026-12-01/otel-injection-preview.json`, local receipt) and
[review-only values](../../../tests/e2e/p1/otel-operator-preview-values.yaml).
The candidate is OpenTelemetry Operator0.164.0 / chart0.130.0.
The chart renders 18 objects including two test Pods: four CRDs, two ClusterRoles, one ClusterRoleBinding, and one mutation and validation webhook configuration each.
A dedicated Namespace and Instrumentation CR are additional. Controller requests are 100m CPU/128Mi; limits are 500m/256Mi.
No new Konnect contract or monthly service is proposed. Local cluster resource usage increases.

Pod mutation matches only `default` / `agent-mcp-e2e-demo` namespaces and the label
`demo.konghq.com/project=agent-mcp-e2e-demo`.
The Pod webhook uses failurePolicy=Ignore; an uninjected canary fails trace acceptance.
CRDs/RBAC remain cluster-scoped, so this is not a namespace-only change.
Pin the Python injection image/digest, OTel versions, container name, Alpine musl setting, and duplicate-instrumentation controls in the pilot.
Collector/Tempo output remains planned P3 work.

For rollback, remove injection annotations/labels and recreate only new-scenario Pods, then stop/remove the added Operator.
Helm rollback does not restore CRDs; retain them until remaining CRs and ownership are checked.
This shared change is separate from Kong Operator2.4.0. Saving the preview does not authorize installation.

## Sequence and decision points

1. The user decides the three-stage native guard and additional OpenTelemetry Operator proposal. If avoiding an Operator, compare a repository-managed runner/Deployment and partial tracing.
2. Codex then prepares bounded Source/Proxy and injection-canary diffs and stop procedures. The user retains Konnect UI operations; changing the API writer requires an explicit decision.
3. Finish P1 registration/one Tool round trip and generated-MCP SDK injection, then freeze paths/writers, guarantees, and remaining estimates. Initial remaining-probe estimate: 1–3 hours, revised from results. Preserve the four-hour total P1 cap.
4. Only after G1 acceptance, move #219 to P2. Do not first update shared Kong Operator/CRDs or apply the whole environment.

## Reproduction and attempt history

Use dedicated virtual environments matching versions in the trace evidence.
Gateway probes use existing images and delete only their exact run names/owner labels.
When using `--keep-for-runtime-probe`, finish the sources probe in the same execution and verify its cleanup receipt.
Do not store original PII or credentials; stub events retain detection flags and order only.

- gateway-probe-01 through 03: Docker Desktop internal networks did not publish host ports, so cases did not run. All created resources were removed. A dedicated bridge with masquerading disabled and loopback ports resolved this.
- gateway-probe-04: AI Gateway2.3.3 did not enable ai-proxy, so configuration failed. Corrected to ai-proxy-advanced; unexecuted cases do not count as passed.
- sources-probe-01: HTTP against a default HTTPS route returned426. Explicit HTTP only on local fixture routes resolved this.
- sources-probe-02: Communication and mixed execution succeeded, but the comparison used data=None for unstructured MCP output. Normalize content text; the standard Gateway3.15 rerun matched.
- gateway-probe-06: Final 25-case measurement. All eight directional-chain acceptance cases also passed offline evaluation.

The existing uncommitted `docs/testing/troubleshooting-log.md` belongs to another writer; preserve it and use this separate attempt history.

## December 2 amendment: official musl payload and runner compatibility

While awaiting the shared-architecture decision, an independent local probe ran.
See the injection evidence (`docs/testing/evidence/e2e-p1-2026-12-02/injected-runner-01.json`, local receipt) and
[probe](../../../tests/e2e/p1/injection_probe.py).
The official Python injection image `0.66b2-6` (digest `077d9a66387e611aaa1a2165c987cd0935dfe23a309722d257bb5edad6f6a94c`)
supplied `/autoinstrumentation-musl` read-only to unchanged runner0.5.0/0.10.0.
The existing entrypoint and `MCP_SERVER_PATH` confirmed SDK startup through Python sitecustomize before FastMCP.

Both passed with SDK1.45.2, requests instrumentation, four native FastMCP spans with connected parents, and the expected Tool result.
Runner0.5.0 used Python3.12.13/FastMCP3.3.1; runner0.10.0 used Python3.14.9/FastMCP3.4.11.
Evidence pins all runner/injection digests. Containers had no network or credentials and were removed after execution.
This proves Linux/arm64 musl startup simulation, not Kubernetes webhook behavior or OTLP delivery.

Read-only checks also found no known `minikube` context in the current kubeconfig, and no current-context was set.
This does not establish that the cluster itself was deleted. No desktop/EKS context switch or kubeconfig mutation occurred.
The user's subsequent acceptance and surviving-profile checks enabled the cluster validation below.

## December 2 amendment: adopted cluster canaries

- Reused the original profile/container and K8s v1.35.1/4CPU/12GiB. Restored the originally unset current-context after start populated it, then always selected context explicitly. Old API counts and both MCP meta-tool sets passed before/after checks.
- Installed pinned Operator0.164.0/chart0.130.0. Three labelled Pod dry-runs received SDK injection; the same annotation without the Project label did not.
- A new Pod reused actual generated-MCP init/runner/PAT Secret references; another reused the Product image. A metadata-only OTLP sink verified actual parents in two runs. Original/canary app.py hashes matched and canaries were absent from old Service endpoints.
- The second `cluster-trace-01.json` run stopped reading after the API span arrived, before the MCP batch. A later read found its parent client span. The probe now waits for all parents; both `cluster-trace-02.json` runs pass. Headers and MCP _meta were both supplied. Agent/A2A/LLM/Tempo remain outside this check.
- Proxy Service/Route/PluginBinding are Programmed. Discovering the real Source-prefixed operation returned ten rows with mean11.09°C on direct/Proxy paths, matching fixture golden. The first attempt used an obsolete unqualified name; retain that failed receipt. Proxy checks followed no redirects.
- Eight owned SDK fixture resources were removed. Changed the CLI wait to45s to avoid the30s grace boundary; the added SIGTERM handler passed local exit0/0.493s. Retain the approved Operator/CRDs and four registration Proxy CRs.

Exclude environment receipts from the public repo and store byte-identical copies in the private Project runtime-receipts. Public candidates are reusable code and input templates. The user registration step is tracked privately; after registration, bound mixed-source validation to about15–30 active minutes while preserving the four-hour total P1 cap.
