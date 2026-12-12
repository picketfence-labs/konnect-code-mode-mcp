# Prepare S0 connections and check one Gateway variant

> 日本語: [s0-harness.md](s0-harness.md)

These developer tools provide a fixed Provider/mock Guard, an observing and faulting relay to the real PII RPC, a client for one Gateway variant, and scoped log/trace reads. **Actual Gateway S0 acceptance is not established.** Keep transport unit fixtures separate from actual Gateway and NLP results.

## Inspection scope after independent review

The fixture counts arrivals at all five hops separately from processed calls, including arrivals rejected by limits, deadlines or malformed bodies. Missing counts or extra arrivals fail validation. Earlier live receipts lack these counters: they establish processed hops and the client's single POST, not zero rejected downstream arrivals. Local regression results do not retroactively strengthen those receipts.

Downstream fixture credential checks cover fixed synthetic credential literals in bodies/headers and the `E2E-Runtime-Key` header name. The PII relay checks that header name and rebuilds outgoing headers to real PII. Arbitrary runtime caller/hop key values in downstream bodies or renamed headers remain unconfirmed. Reports expose this through `credential_inspection` and `runtime_key_values_scanned=false` on downstream planes. Client/selected-sink scans of supplied runtime key values have a different scope. Tempo inspection also checks attribute names stored in OTLP `key` values, including nested KeyValue lists.

The existing count of 26 is a count of labeled executions. `S0-05-request` and `S0-05-response` share one tool-roundtrip stimulus, with separate assertions for request tool schema and response tool structure. They are not two independent directional stimuli. Reports identify their common `stimulus_group`.

## Prepare the reviewed setup

Use the dedicated AI Gateway 2.3.3 with S0-only Models, Policies, authentication, and closed internal targets. CP/Kubernetes changes, image supply, exact error status/timeout contracts, rollback, identity/binding checks, and required independent review need a separate execution decision. These tools do not create resources or authorize a run.

Keep the accepted real PII image/profile/NLP configuration. Its JSON-RPC endpoint is HTTP `POST /` with method `llm.v1.sanitizePrompt`. `/llm/v1/status` is health, not the RPC endpoint. The proposed S0 fixture exposes these ports; its Service and forwards are not deployed yet.

| Port | Purpose |
|---|---|
| 8080 | Fixed Provider, mock Guard, health, non-sensitive evidence |
| 8081 | Input Sanitizer relay to real PII RPC |
| 8082 | Output Sanitizer relay to real PII RPC |

S0-only input/output Policy host/port changes must target the corresponding relay. It preserves request/response bytes and drops incoming credentials. It does not modify the real PII source/image/profile or add runtime JSON transformation/redaction. Original metadata is intentional at the PII RPC boundary; its absence downstream is checked separately.

## Describe before sending

From the repo root, describe a variant without reading keys, Kubernetes, or HTTP. Output contains payload hash/bytes and the required scenario/profile/phases. `CONFIG_FILE` is a JSON path; an empty JSON object is sufficient for describe.

```sh
python3 -B tests/e2e/p4/gateway_s0.py --config CONFIG_FILE --case S0-04
```

Use this configuration shape. Uppercase values and ports are placeholders, not current bindings. Replace them with verified Pod UID/image and approved forwards. Store the caller key in an owner-only 0400/0600 file, never directly in JSON or argv.

```json
{
  "run_id": "0123456789abcdef0123456789abcdef",
  "gateway_url": "http://127.0.0.1:18080",
  "fixture_url": "http://127.0.0.1:18081",
  "caller_key_file": "PRIVATE_CALLER_KEY_FILE",
  "expected_http_status": 200,
  "request_timeout_seconds": 45,
  "fixture_settle_ms": 2500,
  "gateway": {
    "context": "minikube",
    "namespace": "agent-mcp-e2e-demo",
    "pod": "e2e-ai-gateway-POD_SUFFIX",
    "pod_uid": "POD_UID",
    "container": "CONTAINER_NAME",
    "image": "IMAGE_REFERENCE@sha256:IMAGE_DIGEST"
  },
  "fixture": {
    "run_id": "0123456789abcdef0123456789abcdef",
    "service": "e2e-s0-fixture-0123456789abcdef0123456789abcdef",
    "service_uid": "SERVICE_UID",
    "pod": "e2e-s0-fixture-POD_SUFFIX",
    "pod_uid": "FIXTURE_POD_UID",
    "image": "PII_IMAGE_REFERENCE@sha256:IMAGE_DIGEST"
  },
  "observe": {
    "loki_url": "http://127.0.0.1:18082",
    "tempo_url": "http://127.0.0.1:18083"
  }
}
```

Cluster DNS connections allow the existing dedicated Gateway/PII Services and the run-specific fixture Service only. For localhost, verify the forwarding destination separately. Pod UID/image and ready EndpointSlice checks do not prove the localhost mapping or CP Policy intent.

## Check fixture readiness before sending

Name the fixture Service `e2e-s0-fixture-RUN_ID` and use that same Service in both Sanitizers, the mock Guard, and the fixed Provider target. Create the Service/Pod before CP configuration refers to it, so an old negative DNS cache entry for a shared name is not reused. Order setup as PII, fixture, ready EndpointSlice/DNS check, CP apply/sync, then one variant. Stop without sending and clean up if setup exceeds the fixture's 120-second admission window.

Bind `fixture` to the created Service/Pod UIDs, matching run label, and pinned image. This command reads Kubernetes metadata and resolves the name using the OS resolver and Kong DNS library in the same Gateway Pod and pinned 2.3.3 image. It makes no HTTP/business POST. Describe is the default; use `--execute` for the actual checks.

```sh
python3 -B tests/e2e/p4/s0_fixture_readiness.py --config CONFIG_FILE --execute
```

The check requires both resolvers to return the Service IP and verifies Pod/Endpoint UIDs, Ready state, image, and ports. Missing or mismatched evidence and Gateway restarts stop execution. The real Gateway client repeats this check before its fixture-start POST. The library check uses an independent short-lived process: it does not inspect or clear running workers' caches. Run-specific names and setup order avoid old-name negative cache entries; actual Gateway behavior still needs separate validation.

## Prepare the fixture and fault mode

This command shape is for use after S0 setup review. `RUN_ID` is the same 32-digit hex ID as the client configuration. `PII_URL` is the real internal PII HTTP root. Take `FIXTURE_SCENARIO` and `PROJECTION_PROFILE` from describe. Use a fresh fixture process for one variant, with no reuse/reset endpoint. Keep stage-wide accounting separately; restarting a fixture must not reset role budgets.

```sh
python3 -B tests/e2e/p4/s0_fixtures.py --bind 0.0.0.0 --port 8080 --run-id RUN_ID --scenario FIXTURE_SCENARIO --projection-profile PROJECTION_PROFILE --output-kind OUTPUT_KIND --pii-url PII_URL --input-pii-port 8081 --output-pii-port 8082 --max-body 262144
```

The fixture's larger body allowance covers RPC/Guard envelope overhead. It is separate from the Gateway's 65536-byte limit, so the fixture cannot masquerade as the Gateway's 65537-byte rejection. Sanitizer `*_error` modes return a fixed 503 before real PII dispatch. `*_timeout` modes delay before returning 503. Guard/Provider error/timeout modes are also fixed at startup. Delay is capped at 45000ms, admission lasts 120 seconds, with one Provider call, two Guard calls, and one RPC per PII direction.

For timeout variants, specify the actual Policy's `native_timeout_ms`, set fault delay above it, and set client timeout above the native timeout. The client also checks that the response arrives around the native deadline and before the delayed 503. A late error is not a timeout pass. Stop if an in-flight/upstream completion is ambiguous; cancellation does not prove the real PII computation stopped.

## Send one variant explicitly

Add `--execute` only after the setup and execution scope are approved. There is at most one Gateway POST, with no redirect/retry. One fixture case-start POST prevents replay even for auth negatives with zero upstream calls. It cannot reset scenario, run ID or counters. Health/evidence use three GETs in total. The client checks run/scenario, fresh fixture state, PII configuration and Pod identity around the send. Configure the exact negative-case HTTP status from the actual contract.

```sh
python3 -B tests/e2e/p4/gateway_s0.py --config CONFIG_FILE --case S0-04 --execute
```

| Case | Variant |
|---|---|
| S0-01 | Normal |
| S0-02-email/phone/marker | Synthetic input PII |
| S0-03-email/phone/marker | Synthetic output PII |
| S0-04 | The original failing mixed JSON |
| S0-05-request/response | Tool schema/arguments and tool_calls |
| S0-06 / S0-07 | Input/output Guard refusal |
| S0-08 / S0-09 | Input/output Sanitizer fault |
| S0-10 / S0-11 | Input/output Guard error |
| S0-12-sanitizer/guard/provider | Timeout |
| S0-13-65536/65537 | Byte boundary |
| S0-14-missing/wrong | Caller-key negative controls |
| S0-15-guard/provider | Internal-stage bypass negatives |
| S0-16 | [Stage-ledger/grant](stage-budget.en.md) refusal before dispatch. After local fixed-response preload, Gateway POST0 and downstream0 |

The report separates behavior, observation planes and coverage; `s0_acceptance` remains `NOT_EVALUATED`. It checks non-PII JSON keys/types/values, designated PII removal, stage order/counts, caller headers and original metadata. Payloads and exception text are not emitted. FAIL/UNCONFIRMED never advances automatically to another variant.

## Connect log/trace reads

With `observe`, the client scans the selected Pod stdout and scoped Loki/Tempo GET results. For standalone read-only collection, provide the same run's UTC start/end, Gateway scope, synthetic sentinels and backend URLs. This is not a general historical log reader.

```sh
python3 -B tests/e2e/p4/s0_collect_observations.py --config OBSERVATION_CONFIG_FILE --execute
```

Stdout uses a specific Pod UID/container, time window and byte limit. Loki uses the dedicated namespace/Pod query; Tempo reads only the run's trace ID. Raw data is inspected in memory; output retains verdicts/counts/hashes only. Key inspection uses the client's in-memory value, or a standalone collector's dedicated `caller_key_file`, never a key literal in JSON.

Loki scans the entire JSON response, including labels, for leaks. Tempo examines actual spans under `batches` or `resourceSpans`: every span must have the expected trace ID, a valid span ID and the matching project resource attribute, and at least one span must declare `ai-gateway` or `kong-gateway`. It accepts hex/base64 IDs and `scopeSpans`/`instrumentationLibrarySpans`. An ID echoed in an error message or arbitrary attribute is insufficient. Matching declared resource attributes does not authenticate the emitter or prove all hops or sinks. Diagnostics retain only Loki line count, run-ID presence and limit detection, plus Tempo span count, Gateway span count and correlation verdict.

After scanning all response headers for leaks, the client retains X-Kong-Request-Id only when it is a single 32-character lowercase hex value. The collector can correlate stdout/Loki without the run ID when exactly one default Kong access record matches that response ID, the POST path and the observed HTTP status within the same Pod/time window. Missing IDs, wrong paths/statuses, duplicate records and IDs embedded in arbitrary JSON do not establish this correlation. Diagnostics distinguish run-ID presence from native access matches. This does not establish separate access/error completeness or all-log coverage.

When Loki retains Docker JSON envelopes, the collector decodes exactly one layer after checking unique `log`/`stream`/`time` fields, their types, stdout/stderr and a timestamp inside the same trial window. Only a single stdout record can establish access correlation. Stderr, arbitrary JSON embeddings, nested envelopes, duplicate fields, multiline records and unknown/out-of-window timestamps cannot establish it. A malformed envelope keeps completeness unconfirmed even alongside a valid match. The full original response, including labels and envelopes, still undergoes leak inspection; per-stream counts are diagnostics and do not establish independent access/error completeness.

Unconnected access/error logs and Konnect analytics, log rotation, export routing, sampling and retention are not proven by returned query data. Missing/truncated data is UNCONFIRMED and leakage is FAIL. Incomplete coverage exits 2 and does not issue full live S0 acceptance.

## Validate locally and stop

The connection tests use Gateway/PII transport unit fixtures. They do not establish actual 2.3.3, NLP, CP or Kubernetes compatibility.

```sh
python3 -B -m unittest discover -s tests/e2e/p4 -p 'test_*.py' -v
```

Stop the foreground fixture with Ctrl-C/SIGTERM. The client ends after one variant. A stop request alone proves neither remote cessation nor avoided charges. Record ambiguity and stop new sends. CP/Kubernetes disable/remove/readback uses the separately approved IDs/UIDs and rollback procedure.

The existing `demo-repo/v0.1` tests layout and Operator/Kubernetes recipe remain. PII source/image/profile, UI/Guides and shared resource writers are unchanged. See the [P4 entry](README.en.md) and [live preview](live-integration-preview.en.md).


## Host-side independent logs and US analytics

`s0_host_observations.py` is an optional read-only host process separate from the Gateway client. Describe is the default. Even with `--execute`, it does not change resources, feature gates or logging settings, or POST to a Gateway/Provider. Existing management credentials go only to the host kongctl child environment, never the Gateway client, fixture or observation JSON. It does not issue full S0 acceptance.

```sh
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json --execute
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json --execute --harness-report /private/tmp/s0-harness-report.json
```

Provide the same run's `run_id`, `gateway` Pod UID/container/image, `window_start`/`window_end`, `gateway_request_id`, `request_path`, `http_status` and owner-only `caller_key_file`/`hop_key_file`. `node_reader` specifies the existing Promtail `namespace=observability`, `container=promtail`, `pod`, `pod_uid`, `daemonset_uid` and `image`. `analytics` specifies the dedicated `gateway_id`, current `node_id`/`config_version` and pinned `cli_path`/`cli_sha256`. Bind these to the reviewed preview and current run; never store key or PAT literals in JSON. Read before deleting either key, within 15 minutes of the trial, for a window no longer than 10 minutes.

The reader uses the existing read-only mount, verifies the Promtail owner/UID and same-node placement, and reads only the Docker log file for the bound Gateway container ID, below 1 MiB. It requires a fresh Gateway Pod, zero restarts, proxy access=/dev/stdout and error=/dev/stderr, and no rotations before or after reading. Selected-window envelopes are scanned separately. Access requires exactly one matching response ID/path/status; both streams need nonempty positive controls. Missing data, UID/container changes, stale Pods, rotation, malformed records or limits cannot pass. Reports contain counts/hashes/verdicts, never raw logs. This observes the current file and selected window, not retention or all sinks.

Analytics verifies CLI ownership/mode/hash, the US organization and a synchronized DP node/config version bound to the current Pod hostname. It queries `llm_usage` at `https://us.api.konghq.com/v2/metrics` once, filtering by both Gateway and node, enclosing the trial window in minute boundaries, and requesting ai_request_count/total_tokens/cost with at most 10 groups. Empty data, a wrong node, shifted windows, truncation or warnings remain unconfirmed. Internal model calls are not user Gateway POST counts; reported cost is not the bill. The entire response is scanned for the live caller/hop keys, synthetic PII and original metadata; credentials and raw responses are omitted from reports.

The current cluster rejects `PodLogOptions.stream`; this tool does not enable it. US CLI read success does not repair the MCP regional 403. Live checks established the US query and existing mount capability only. No full S0 run has yet used this observer with live caller/hop keys and all source bindings. Positive/negative unit fixtures do not establish live all-plane acceptance; a new concrete preview and user execution decision are still required.

`--harness-report` binds the same run, time window, response ID/status and Pod UID/image, then connects the three planes in a new integrated report. It preserves the original harness report/coverage and never overwrites an existing FAIL. Integrated coverage PASS does not replace independent review or full S0 acceptance; `s0_acceptance=NOT_EVALUATED` remains. Describe does not read the harness file either.

The Gateway harness also accepts an optional `hop_key_file` so its client-response, stdout, Loki and Tempo scans include the live hop key. Keys are used only in inspection memory and are never added to request headers/bodies or reports. The host observer requires both key files and starts no collection when either is missing.


## S0-only entry for language detection without textual features

The pinned `v0.3.1-ja` PII image returns original text with HTTP 200 when langdetect raises `LangDetectException` for a standalone email address or phone number. This was reproduced through the real Gateway and the same image. A passing mixed-JSON case does not cover it. Keep the failure evidence and the original fixtures and expectations.

`tests/e2e/p4/pii_demo_wsgi.py` loads the installed PII app and falls back to an already loaded language only for this exception (`ja` in the Japanese image). It does not replace sanitization, regexes, models, or text. Missing loaded pipelines prevent startup; successful detection and unrelated exceptions are unchanged by the helper. This is an explicit demo repair, not a fix to the original image or a product-wide guarantee.

Mount this entry and `pii_language_fallback.py` in a dedicated read-only ConfigMap and pass `--pythonpath /opt/e2e-pii,/app,/app/ai_pii_service pii_demo_wsgi:app` to Gunicorn in the temporary S0 PII Deployment. Keep the image digest, Japanese model, non-root/read-only settings and resource bounds. Teardown includes the added ConfigMap and only the trial-owned resources. Permanent PII, UI and Guide changes are excluded.

Five helper unit controls and twelve real Gunicorn HTTP conditions in the same image, with network none and UID10001, passed: standalone email/phone/marker, mixed and nested JSON, non-PII preservation and a 400 negative control. Record repaired Gateway results, full S0 acceptance and independent review separately. Under the user's Task249 continuation instruction, routine repairs and tests within the agreed scope do not wait for per-case approval.


## Real tool-only and internal-route bypass contracts

On 2.3.3, a tool-only reply (`content: null`) retained tool_calls but made zero output Sanitizer RPC calls. The S0-05 unit Gateway and expected stage sequence now match those four observed stages. The report explicitly records the output PII plane as unexercised, with no tool-argument sanitization proof, and limits coverage to eleven planes. It does not claim twelve-plane coverage or PII redaction inside tool arguments. Full-byte client leak checks remain: injected PII in tool arguments fails. This exclusion cannot hide a normal reply, an actual output RPC, or a failed observation.

S0-15 pairs each internal URL with its correct body model (`e2e-s0-guard` or `e2e-s0-provider`) before testing the ordinary caller's ACL. The old request kept the public model and returned 500; retain it as a failure against the expected 403. Verify 403 and zero downstream calls for the correctly routed request separately.

## Request-body boundaries and the PII text limit

S0-13 checks the public Gateway's total JSON-body boundary at 65536/65537 bytes. The Japanese PII image's Sudachi tokenizer has a separate 49149-byte limit per text, so the boundary fixture uses two messages below that limit. The total body size stays exact, and the Provider observation checks both message contents and roles. This does not prove support for a single 65536-byte text. The earlier single-text HTTP500 (PII RPC400) remains a failed result.

The oversized 65537-byte request must receive HTTP400 from the AI Gateway body parser. The saved source branch and observed zero downstream calls support correcting the harness's earlier 413 expectation. An arbitrary 4xx/5xx response is not accepted. Internal-route bypass negatives select their internal Model before testing the ACL's 403 denial.
