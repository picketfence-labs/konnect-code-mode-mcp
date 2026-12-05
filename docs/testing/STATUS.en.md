# Availability and validation status

> 日本語: [STATUS.md](STATUS.md)

As of 2026-12-03, with the Operator, dedicated AI Gateway, Alloy/Tempo and bounded P2/P3 regressions additionally checked on December 4. Other versions/metadata refer to December 3 observations. These do not prove a clean-clone rebuild or live state when this page is read.

Target placement (user instruction, 12/3): dedicated AI Gateway 2.3.3 and Insurance/Weather Guide run in the same Minikube cluster. Custom Guide images use ghcr with pinned digests. Dedicated DP2 deployment/connection was verified on December4. Guide protocol canaries run from cache and both direct A2A versions passed. On December 5, two dedicated Agents were registered and actual AI Gateway2.3.3 Cards plus ten buffered/incremental-stream/cancel cases passed. Final ghcr images and LLM/MCP integration remain pending.

The two-DP architecture was approved on 2026-12-03: DP1 is standard Gateway3.15; DP2 is dedicated AI Gateway2.3.3. Both DPs and Guides target the same Kubernetes cluster. Read the [decision](../development/decisions/0010-two-dataplanes-kubernetes.en.md) separately from runtime status below.

## What you can try and what is in progress

| Feature | Status | Evidence boundary |
|---|---|---|
| Chat UI directly connected to Weather/Insurance MCP | Existing | Prior UI demonstrations and case evidence; workload metadata checked on 12/3 |
| Weather API/aggregation and Insurance queries | Existing | Fixtures and earlier cases retained; not acceptance of the new E2E path |
| Standard Gateway Weather MCP Proxy | Bounded validation | Ten March records for one city and mean 11.09°C matched the direct control |
| API/remote MCP mixed server | Read-only controls applied | December5: five mappings/six controls;17 API plus four remote tools, fifteen denied schemas and zero generated mutation functions. Product health/Weather10/11.09°C and model-fixture/Guide SDK→actual MCP passed. [P4](p4/README.en.md#verify-read-only-sources-and-actual-mcp) |
| Directional three-stage Sanitizer/Lakera path | Bounded validation | Real AI Gateway with protocol stubs, eight acceptance cases, buffered only |
| SDK injection into generated MCP and parent spans | Bounded validation | Admission and two MCP/API/OTLP runs; generated-code hashes match |
| Insurance/Weather Guide A2A protocol canaries | Bounded validation | Ten direct and ten Gateway-transit cases: A2A0.3/1.0, incremental streams and0.3 cancellation. [P4 results](evidence/p4-2026-12-04/README.en.md) |
| UI A2A delegation source | Bounded validation with model fixture | Eight contracts/types/build, two real-Gateway paths and browser progress/completion. Not activated in deployed UI |
| Guide model/MCP runtime source | Bounded fixture validation | Twenty contracts on host and nonroot Node22 image; deployed canaries unchanged. [Contract and limits](p4/model-runtime.en.md) |
| Guide real business/Provider execution, full-hop bodies and KongAI switching | Not accepted | Source/fixture success does not prove full Agent/provider integration |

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

1. Use the read-only mixed server with all six Insurance Sources for full business-query acceptance; current real checks cover Product health and one-city Weather only.
2. Check legacy MCP/API regressions, stop/resume, and rollback after infrastructure updates.
3. Integrate actual A2A, LLM calls from Chat UI conversation logic and both Guides, full-hop bodies, and parent-linked traces.
4. Test real guard pass/reject/failure cases, protected bodies, and cost deduplication.
5. Verify Gemini to Opus to Gemini with unchanged Agents and a user rerun of the demo guide.

## Read the evidence

[P1 results](p1/p1-results.en.md) retain probe boundaries and failed attempts. Earlier statements such as “not installed” describe the time of that record. Use this page for the current summary. Eight SDK test resources were removed; the added OTel Operator and registration Proxy remain. P1 made zero live KongAI/Lakera calls.

The public repository contains reusable sources, fixtures, and templates. Credentials, concrete management IDs, and environment receipts are not public. This document does not imply that a third party can independently reproduce every result from non-public evidence.

