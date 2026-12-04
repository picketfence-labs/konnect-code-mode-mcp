# Inspect body logs and traces with Alloy, Loki and Tempo

> 日本語: [README.md](README.md)

On December 4, 2026, dedicated Alloy 1.22.0 and Tempo 3.1.1 were deployed in Minikube. Protected synthetic logs, Grafana log/trace links, and SDK traces from generated MCP to an isolated Product API were verified. Permanent UI, A2A, LLM and both Gateway exporters remain later work.

## Placement and writers

| Component | Placement and input | Writer and verified scope |
|---|---|---|
| Alloy | `agent-mcp-e2e-demo`, ClusterIP OTLP HTTP4318/gRPC4317 | `config/observability/e2e.alloy` and renderer. Receiver-only; no bulk Pod tailing or Kubernetes API permissions |
| Tempo | Same namespace, monolithic mode, internal query3200/OTLP4318 | `e2e-tempo.yaml` and renderer. No Kafka or additional Operator |
| Loki | Existing Loki2.6.1 in `observability` | Preserve its Helm writer; add protected logs from the dedicated pipeline |
| Grafana | Existing10.3.3 at `http://localhost/grafana` | Repo client manages only two dedicated UIDs and preserves the legacy default |
| Native canary | Isolated generated MCP/Product API replicas with selected SDK injection | Create five labelled resources and remove them after validation. Preserve original workloads, selectors and Secret values |

Pinned images/digests are in [versions.json](../../../config/observability/versions.json). The permanent addition is two ConfigMaps, two Deployments and two Services. No CRDs, RBAC, host mounts or external LoadBalancers are added.

## Input and protection contract

- Require resource `project=agent-mcp-e2e-demo` and an allowed service name. These values do not authenticate a sender. Use the receiver inside the cluster.
- Logs use an OTLP map body with `protocol`, `direction`, a 32-character hex `run_id`, `protection=sanitized`, and string `payload`. Drop raw strings and other projects.
- **Remove PII and credentials at the emitter before sending.** The marker alone does not prove safety. Alloy email, phone and credential regexes are a final check for declared synthetic fixtures; they do not replace AI Sanitizer/Lakera.
- Remove unknown resource/log attributes and body keys. Truncate payload at2048 and mark `truncated=true`. HTTP ingest is limited to1MiB.
- Preserve trace/parent IDs, service and span kind. Normalize dynamic names to role-based operations and remove unknown attributes, events and status messages. Spans with links are outside this contract and are dropped.
- Native SDK spans do not need a custom `run_id` or operation on every span. Correlate runs and logs by trace ID.

## Render, validate and apply

Use Python3, Docker and kubectl from the repo root. Check the existing `minikube` context, dedicated namespace and normal Tunnel entry first. Choose a new output file each time.

```bash
python3 scripts/e2e_p3_observability.py --output /private/tmp/e2e-observability-01.json
```

Validate configuration with the pinned Alloy image's `validate` and pinned Tempo image's `-config.verify=true`. Use versions.json for image tags/digests. Tempo requires an explicit flag value; the first invocation without one stopped before configuration validation.

```bash
kubectl --context minikube apply --dry-run=server -f /private/tmp/e2e-observability-01.json
```

Apply after verifying that the output contains only the six dedicated resources. Do not recreate the namespace or legacy stack.

```bash
kubectl --context minikube apply --field-manager=agent-mcp-e2e-p3 -f /private/tmp/e2e-observability-01.json
```

```bash
python3 scripts/e2e_p3_grafana.py --output /private/tmp/e2e-grafana-preview-01.json
```

```bash
python3 scripts/e2e_p3_grafana.py --apply --output /private/tmp/e2e-grafana-applied-01.json
```

This client uses the existing local anonymous-Admin setup and reads no authentication values. It stops on conflicting UID ownership. A second preview reports no changes and preserves the legacy default.

## Verify the synthetic storage path

```bash
kubectl --context minikube -n agent-mcp-e2e-demo port-forward svc/e2e-alloy 14318:4318 --address 127.0.0.1
```

Run in another terminal:

```bash
python3 scripts/e2e_p3_probe.py --collector http://127.0.0.1:14318 --output /private/tmp/e2e-p3-probe-01.json
```

Thirteen checks cover three logs, three spans and two native-shaped spans, including protection, drops, truncation and parent IDs. This input is synthetic OTLP, not a UI/A2A transaction.

In Grafana Explore, select **Agent MCP E2E Logs** and replace `TRACE_ID` below with a receipt value. Expand a log and use **Open trace** to show Tempo spans. Use the span's log link to return. Both directions were checked through actual clicks.

```logql
{pipeline="agent-mcp-e2e"} |= "TRACE_ID"
```

## Verify generated MCP and injected SDKs

Use the existing Kong/OTel Operators and approved Project label/namespace scope. Substitute the actual source Deployment name. The helper pins source images to running Pod digests and rejects inline credentials or API namespace-local references.

```bash
python3 scripts/e2e_p3_native_canary.py --mcp-source default/MCP_DEPLOYMENT --api-source insurance/product --output /private/tmp/e2e-p3-native-preview-01.json
```

```bash
python3 scripts/e2e_p3_native_canary.py --apply --mcp-source default/MCP_DEPLOYMENT --api-source insurance/product --output /private/tmp/e2e-p3-native-applied-01.json
```

```bash
kubectl --context minikube -n default port-forward svc/p3-native-mcp 18081:8080 --address 127.0.0.1
```

```bash
python3 scripts/e2e_p3_native_probe.py --mcp http://127.0.0.1:18081 --collector http://127.0.0.1:14318 --output /private/tmp/e2e-p3-native-probe-01.json
```

Generated FastMCP3.4.11 Code Mode performed two Product health GET runs. Injected SDKs exported through Alloy to Tempo; the API server parent matched the MCP HTTP client. The test client also records its root span and request/response logs under the same trace. Gateway entry, UI, A2A and LLM are outside this test.

The first probe stopped polling after a span-count threshold and judged the second API span before arrival. A read of the same trace confirmed late arrival. Polling now waits for the actual parent chain. Preserve the initial failure and two successful runs in [results](../evidence/p3-2026-12-04/README.en.md).

```bash
python3 -B -m unittest discover -s tests/e2e/p3 -p 'test_*.py'
```

## Stop, resume and remove

Stop temporary forwards with Ctrl-C in their terminal. The command below checks owner labels, removes only the five native-canary resources and verifies absence. It never deletes the namespace or Secrets.

```bash
python3 scripts/e2e_p3_native_canary.py --cleanup --output /private/tmp/e2e-p3-native-cleanup-01.json
```

Verify dedicated Alloy `replicas=0→1` and rerun its storage canary. This does not test losses during shutdown or in-flight sends. Tempo uses an emptyDir capped at1GiB; Pod replacement loses its data. A1h retention setting is supplied, but timed deletion has not been observed. Legacy Loki retention is unchanged.

Dedicated Grafana data sources are API-managed DB entries. The existing Grafana also uses emptyDir, so rerun the same client after its replacement. Shared Grafana was not restarted. To remove the permanent six resources, verify ownership and delete only the rendered targets; preserve the legacy stack and namespace.

## Verified and remaining scope

Storage, protection and navigation are verified, along with SDK traces from isolated real MCP/API replicas. Regress the original UI screen, Weather health and two MCP handshake/list paths. Full-hop body emitters, Gateway exporters, permanent MCP/API instrumentation and Guide/UI A2A/LLM integration remain incomplete.

The legacy Loki2.6.1/Grafana10.3.3 combination can show a Logs volume parse error while returning log bodies. It reproduced here; logs and Tempo traces rendered successfully. The legacy stack was not upgraded. The Tempo datasource health API is unimplemented in this Grafana plugin and returns404; actual queries and browser rendering verified connectivity.

First-party references: [Alloy1.22.0](https://github.com/grafana/alloy/releases/tag/v1.22.0), [pinned filter](https://github.com/grafana/alloy/blob/v1.22.0/docs/sources/reference/components/otelcol/otelcol.processor.filter.md), [pinned transform](https://github.com/grafana/alloy/blob/v1.22.0/docs/sources/reference/components/otelcol/otelcol.processor.transform.md), [Tempo3.1.1 single-binary config](https://github.com/grafana/tempo/blob/v3.1.1/example/docker-compose/single-binary/tempo.yaml).

Return to [Testing](../README.en.md), [Status](../STATUS.en.md) or [Architecture](../../ARCHITECTURE.en.md).
