# Bounded Gemini Provider canary

> 日本語: [provider-probe.md](provider-probe.md)

The approved canary ran on the dedicated AI Gateway 2.3.3 on December 6. **Both authentication negatives returned the expected 401, but the valid-caller text request also returned 401. The probe stopped after three POSTs.** Gemini text, tools and usage remain unverified. All five current trial resources and the temporary forward were removed. See the [measured result](../evidence/p4-2026-12-04/provider-probe-result-20261206.json) or return to [P4](README.en.md).

## Create only five dedicated resources

[`e2e-provider-probe.yaml`](../../../config/konnect/e2e-provider-probe.yaml) looks up the existing CP and plans CREATE5/UPDATE/DELETE0: a header-only key-auth Strategy, dedicated Consumer, deferred caller Credential with TTL1800 seconds, exclusive Consumer Group and one Gemini Model. No existing CP/Store/Vault/Provider/shared Gateway/UI/Guide/Source/Pod change.

The Model uses `/e2e/provider-probe/v1/chat/completions`, fixed body model `e2e-provider-probe`, existing `e2e-kongai-openai` and target `gemini/gemini-3.8-flash`. Bind its URL to the reviewed existing KongAI origin/path. No auth override, streaming or payload logging. SDK/dedicated-DP retries0; connect/write timeout10 seconds and read30 seconds. See the [safe plan summary](../evidence/p4-2026-12-04/provider-probe-plan-20261205.json). Full plan/IDs stay private.

## Approved traffic and allowance

- At most eight client POSTs across the entire trial. The normal path uses five: two auth negatives, one text request and two toy-tool requests. No SDK/dedicated-DP retries.
- Request bodies at most4096 bytes, requested output at most1024 tokens. Only public markers and number17, with no actual User questions/PII/customer data.
- Configured prices:0.75 input/3.75 output USD per million tokens. Configured-price estimate belowUS$0.1; approved allowance **up to US$1**. Response-usage estimates are not invoice verification. Stop before traffic if reviewed target/prices change.
- Zero Lakera/MCP/business-API/A2A/Opus requests. No new paid subscription or expanded allowance.

This is synthetic Provider interoperability, separate from adopted three-stage guards, protected bodies, full-hop traces, permanent UI/Guides/ghcr, business goldens and complete Cost-event reconciliation. Never direct the normal UI to this unguarded canary.

## Execution and cleanup

For another trial, obtain its scoped preview/confirmation and verify the frozen plan/hash, CP ownership, five-resource absence and target/pricing binding. Generate a separate caller key and create the resources without values in plans/argv/Git. Do not reread the KongAI key. After readback/DP propagation, open a loopback-only forward to the existing Service and run the [SDK probe](../../../tests/e2e/p4/provider-probe.mjs) once:

```bash
node tests/e2e/p4/provider-probe.mjs --execute=true --base-url=http://127.0.0.1:LOCAL_FORWARD_PORT --output=/PRIVATE/NEW_PROBE_RECEIPT.json --max-requests=8
```

Supply only `E2E_PROVIDER_PROBE_CALLER_KEY` in the process environment. The probe uses the existing Guide's pinned AI SDK7.0.92/OpenAI-compatible3.0.44. It rejects non-loopback destinations, redirects, streaming, another model, excessive bodies/responses and the request cap. The only local toy function returns17 once. Persist marker/tool checks, numeric usage and safe request IDs, never raw bodies/headers/exceptions.

On success or failure, stop the forward. Bind a cleanup preview to **only the five IDs returned by this trial**, then remove them in dependency order. Never remove the CP, existing four auth resources/two secrets/Agents/namespace. Preserve partial results and never retry creation/traffic blindly. More than eight total requests needs another decision.

## Measured result and limits

| Request | Observation | Assessment |
|---|---|---|
| No caller key | HTTP 401 | Expected authentication negative |
| Wrong caller key | HTTP 401 | Expected authentication negative |
| Text with the intended caller key | HTTP 401 | Failed; rejecting Gateway or KongAI layer remains unknown |
| Toy-tool round trip and numeric usage | Not run or received | Compatibility and charges remain unverified |

After the initial five creates, CLI 1.30.0 emitted a Credential DELETE/CREATE pair for decreasing remaining TTL and unreturned `managed_by` metadata. The operator stopped before traffic and discarded the caller key. The user then approved replacing only that Credential under the same Consumer with TTL1800 seconds. One delete and one create were followed by a single probe. The two known post-plan differences were classified and never applied.

The normal delete plan omitted the Credential and contained four operations. The operator combined it with the CLI-generated exact Credential DELETE, bound every ID to the creation receipt and enforced Model→Group→Credential→Consumer→Strategy order. No CP manifest entered deletion scope. The original Credential and all five current resources were removed; every created ID is accounted for. Existing Agent2/Provider2/Vault1/Store1 ID lists match the baseline.

Dedicated-DP access logs confirm three 401 responses. Stored status/request IDs and existing logs do not identify the rejecting authentication layer. The original KongAI key was neither reread nor changed. Gemini success, initial Vault resolution, actual upstream arrival and actual charges remain unknown; do not report a zero charge. Lakera/MCP/business-API/A2A/Opus requests were zero.

The two [local fixture](../../../tests/e2e/p4/provider-probe-fixture.mjs) contracts cover a synthetic five-request text/tool flow and stopping at one request without caller output. They do not turn this real 401 result into a pass. Next, distinguish native caller authentication, CP→DP propagation and KongAI authentication. Preview any needed additional execution against the remaining request allowance. No automatic retransmission occurred.
