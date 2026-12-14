# Availability and validation status

> 日本語: [STATUS.md](STATUS.md)

As of 2026-12-03, with the Operator, dedicated AI Gateway, Alloy/Tempo and bounded P2/P3 regressions additionally checked on December 4. Other versions/metadata refer to December 3 observations. These do not prove a clean-clone rebuild or live state when this page is read.

**Task249 P4 update (2026-12-13):** The fixed cases were accepted as a composite across two runs. The first passed four S2 cases and the single-role Weather and Insurance UI conversations; the continuation passed the both-role and cancellation UI conversations. The earlier six cases were not replayed, and source, images, and goldens remained pinned across both runs. The continuation recorded 11 model requests, bringing the cumulative count to 257. All P4 cleanup checks passed, and the dedicated Policy was restored and read back after temporary disablement. Lakera tests were skipped at the user's direction; the Lakera Project UI was not checked. P5 and the user's demo rerun remain pending.

**P5 update (2026-12-14):** The fixed Weather and Insurance conversations passed with both Opus and Gemini. The final Gemini Insurance check used published Guide source `1a1e5c0`; a separate reviewer confirmed stop, grant removal from all three runtimes, and restoration of Gemini targets and the dedicated Policy. Including failed trials, the total is 294 requests and USD 2.03164425 in configured known cost plus unknown reservations. The Opus and final Gemini passes used different Guide images, so the roundtrip with unchanged code, environment, and images remains incomplete.

**Final checks (2026-12-14):** CI runs the 26 cost-profile/P5 transition regressions, including the repaired Mac socket paths. Actual legacy Weather/Insurance MCP aggregates matched fixed goldens; the temporary forward was stopped. An explicit A2A CLIENT span was added in source; all 20 UI tests and type checking pass on fixed Node22. Protected body emission, native Gateway cost-event joins, Gateway/MCP/API trace delivery, the unchanged-version model roundtrip, stop/new-run resume and user replay remain unconfirmed.

Target placement (user instruction, 12/3): dedicated AI Gateway 2.3.3 and Insurance/Weather Guide run in the same Minikube cluster. Custom Guide images use ghcr with pinned digests. Dedicated DP2 deployment/connection was verified on December4. Guide protocol canaries run from cache and both direct A2A versions passed. On December 5, two dedicated Agents were registered and actual AI Gateway2.3.3 Cards plus ten buffered/incremental-stream/cancel cases passed. Task249's pinned source/images/goldens were accepted for the fixed P4 cases. P5 switching and the user's demo rerun remain pending.

The two-DP architecture was approved on 2026-12-03: DP1 is standard Gateway3.15; DP2 is dedicated AI Gateway2.3.3. Both DPs and Guides target the same Kubernetes cluster. Read the [decision](../development/decisions/0010-two-dataplanes-kubernetes.en.md) separately from runtime status below.

## What you can try and what is in progress

| Feature | Status | Evidence boundary |
|---|---|---|
| Chat UI directly connected to Weather/Insurance MCP | Existing | Prior UI demonstrations and case evidence; workload metadata checked on 12/3 |
| Weather API/aggregation and Insurance queries | Fixed Task249 goldens accepted in P4 | Fixed cases including four S2 questions; this does not claim broader business or all-Source coverage |
| Standard Gateway Weather MCP Proxy | Bounded validation | Ten March records for one city and mean 11.09°C matched the direct control |
| API/remote MCP mixed server | Read-only controls applied | December5: five mappings/six controls;17 API plus four remote tools, fifteen denied schemas and zero generated mutation functions. Product health/Weather10/11.09°C and model-fixture/Guide SDK→actual MCP passed. [P4](p4/README.en.md#verify-read-only-sources-and-actual-mcp) |
| Directional three-stage Sanitizer/Lakera path | Bounded validation | Real AI Gateway with protocol stubs, eight acceptance cases, buffered only |
| SDK injection into generated MCP and parent spans | Bounded validation | Admission and two MCP/API/OTLP runs; generated-code hashes match |
| Insurance/Weather Guide A2A protocol canaries | Bounded validation | Ten direct and ten Gateway-transit cases: A2A0.3/1.0, incremental streams and0.3 cancellation. [P4 results](evidence/p4-2026-12-04/README.en.md) |
| UI A2A delegation source | Fixed Task249 P4 cases accepted | Four UI conversations—Weather, Insurance, both roles, and cancellation—passed across two runs; earlier cases were not replayed |
| Guide model/MCP runtime source | Bounded fixture validation | Twenty contracts on host and nonroot Node22 image; deployed canaries unchanged. [Contract and limits](p4/model-runtime.en.md) |
| Task249 Guide business cases and UI delegation | Fixed P4 cases accepted | Execution and cleanup were checked in P4. This does not establish full-hop body, general PII/all-sink, or invoice coverage. P5 switching remains pending |

## Observed and planned versions

| Component | Observed/tested version | Plan |
|---|---|---|
| Kubernetes | Minikube v1.35.1, 4 CPU, 12 GiB | Reuse the existing profile |
| Standard Gateway | Running image tag 3.15; P1 fixture 3.15.0.1 | Retain as MCP entry/Proxy |
| Chat UI | Image/package 0.4.0 | Extend the existing UI |
| Weather runtime | Runner0.5.0 / FastMCP3.3.1 | Preserve existing runtime |
| Insurance runtime | Runner0.10.0 / FastMCP3.4.11 | Preserve existing runtime |
| Insurance API | Image v0.1.1, OpenAPI v0.1.3 | Distinguish API and specification versions |
| Kong Operator |2.4.0 / chart1.5.0 / ko-crds1.3.0, revision7 | Applied after G2 on December4; limited regressions passed. [P2 results](p2/README.en.md) |
| Shared AI Gateway (current) | local-ai-gateway / 2.3.2 | Separate worktree; registers two Guides and two Conversion Listeners. Guide upstreams are not running |
| AI Gateway |2.3.3 pinned by index digest; dedicated CP/DP deployed | December4: Pod Ready, Node Fully Compatible, no plan drift. Guide protocol canaries connected on December5; real Model/guard integration remains |
| OTel Operator | 0.164.0 / chart0.130.0 installed | Apply only to selected labels |
| Telemetry | Legacy Loki2.6.1 / Promtail3.5.1 / Grafana10.3.3; dedicated Alloy1.22.0 / Tempo3.1.1 | December4: 13 protection checks, 2 real MCP/API SDK trace runs, navigation and dedicated Alloy resume verified. [P3](p3/README.en.md) |

## Remaining acceptance checks

1. Task249's four fixed S2 goldens passed in P4. Broader Insurance-query acceptance across all six API Sources is not established by this result.
2. Check legacy MCP/API regressions, stop/resume, and rollback after infrastructure updates.
3. The fixed Task249 UI/A2A cases passed in P4. R03 remains unconfirmed for protected bodies at every hop, processing stage, error/truncation display, and sink routing, sampling, and retention. R08 also remains unconfirmed for actual parent/span-link edges from the UI through A2A, the Gateway, and downstream MCP/API services. These remain acceptance requirements.
4. Lakera tests were skipped at the user's direction; the Lakera Project UI was not checked. This is not evidence of general guard, PII, all-sink, or invoice acceptance.
5. The Gemini to Opus to Gemini change with unchanged Agents and the user's rerun of the demo guide remain pending.
6. R04 still requires joining run/role usage to Gateway CostEvents and confirming relay/provider monetary deduplication. Keep configured-rate costs, unknown reservations, Gateway costs, and invoices distinct; matching token accounting alone does not establish cost acceptance.

## Read the evidence

[P1 results](p1/p1-results.en.md) retain probe boundaries and failed attempts. Earlier statements such as “not installed” describe the time of that record. Use this page for the current summary. Eight SDK test resources were removed; the added OTel Operator and registration Proxy remain. P1 made zero live KongAI/Lakera calls.

The public repository contains reusable sources, fixtures, and templates. Credentials, concrete management IDs, and environment receipts are not public. This document does not imply that a third party can independently reproduce every result from non-public evidence.

