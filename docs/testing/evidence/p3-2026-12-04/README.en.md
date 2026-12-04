# P3 live telemetry results

> 日本語: [README.md](README.md)

Bounded tests on December4,2026 used pinned Alloy1.22.0/Tempo3.1.1, existing Loki2.6.1/Grafana10.3.3 and Python injection image0.66b2-6. See the [procedure](../../p3/README.en.md) and [pinned digests](../../../../config/observability/versions.json).

| Perspective | Result | Evidence |
|---|---|---|
| Synthetic OTLP protection/storage |13/13. Store three logs, three parent-linked spans and two native-shaped spans. Check unknown-field removal, nonproject/raw drops, email/phone/credential scrubbing and2048 truncation marker | [probe-02.json](probe-02.json) |
| Real generated MCP→API→Tempo |2/2 after correction. FastMCP3.4.11;41 MCP spans,1 HTTP client and1 API server per run. API parent matches the MCP client; every stored parent edge connects | [native-probe-02.json](native-probe-02.json) |
| Initial asynchronous check | First run passed; second was judged before its API span arrived. A read of the same trace confirmed late arrival, and polling was corrected | [Initial result](native-probe-01.json) |
| Injection boundary | Server dry-run of an unlabelled Pod with the same injection annotation received no SDK. Nothing persisted | [Negative control](injection-negative-01.json) |
| Dedicated Alloy stop/resume |13/13 after0→1. Loss during shutdown or in-flight sends is outside this test | [After resume](probe-after-resume-01.json) |
| Grafana navigation | Actual protected log→Open trace→three spans, and span→logs for the same trace | Two dedicated UID declarations and private browser receipt. Legacy default preserved; second preview has no changes |
| Original environment and cleanup | UI200, Weather health100/12000, four meta-tools in original MCP handshakes/lists. Five native-canary resources absent. Temporary14318/18081/18080 forwards stopped | Environment-specific receipts remain private |

JSON files here contain generated fixture/span identifiers and test results. They include no PATs, credential values, environment dumps or customer records. Distinguish the six permanent telemetry resources, SDK injection, real API traffic and synthetic OTLP inputs.

Five unit regression tests also passed. Readiness requires the API parent and client root, not a span-count threshold. Tempo's initial configuration-check command omitted the required flag value and stopped; `-config.verify=true` succeeded.

Original generated MCP/API Deployments were unchanged. SDK tests used isolated replicas and unmodified CP-generated code. API traffic was health GET only; LLM/Lakera calls:0.

UI/A2A/LLM, Gateway exporters, permanent full-hop API/MCP integration, shutdown loss and timed Tempo retention remain unaccepted. The legacy Logs volume parse error reproduced while body/trace rendering succeeded; the shared stack was not upgraded.
