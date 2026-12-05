# Bounded Gemini Provider canary

> 日本語: [provider-probe.md](provider-probe.md)

KongAI Store population is complete. This next canary checks the dedicated AI Gateway2.3.3 Vault reference, real Gemini OpenAI-compatible buffered text/toy tools and usage. **Not applied, no real traffic, allowance awaiting confirmation.** Return to [P4](README.en.md).

## Create only five dedicated resources

[`e2e-provider-probe.yaml`](../../../config/konnect/e2e-provider-probe.yaml) looks up the existing CP and plans CREATE5/UPDATE/DELETE0: a header-only key-auth Strategy, dedicated Consumer, deferred caller Credential with TTL1800 seconds, exclusive Consumer Group and one Gemini Model. No existing CP/Store/Vault/Provider/shared Gateway/UI/Guide/Source/Pod change.

The Model uses `/e2e/provider-probe/v1/chat/completions`, fixed body model `e2e-provider-probe`, existing `e2e-kongai-openai` and target `gemini/gemini-3.8-flash`. Bind its URL to the reviewed existing KongAI origin/path. No auth override, streaming or payload logging. SDK/dedicated-DP retries0; connect/write timeout10 seconds and read30 seconds. See the [safe plan summary](../evidence/p4-2026-12-04/provider-probe-plan-20261205.json). Full plan/IDs stay private.

## Proposed traffic and allowance

- At most eight client POSTs across the entire trial. The normal path uses five: two auth negatives, one text request and two toy-tool requests. No SDK/dedicated-DP retries.
- Request bodies at most4096 bytes, requested output at most1024 tokens. Only public markers and number17, with no actual User questions/PII/customer data.
- Configured prices:0.75 input/3.75 output USD per million tokens. Configured-price estimate belowUS$0.1; proposed allowance **up toUS$1**. Response-usage estimates are not invoice verification. Stop before traffic if reviewed target/prices change.
- Zero Lakera/MCP/business-API/A2A/Opus requests. No new paid subscription or expanded allowance.

This is synthetic Provider interoperability, separate from adopted three-stage guards, protected bodies, full-hop traces, permanent UI/Guides/ghcr, business goldens and complete Cost-event reconciliation. Never direct the normal UI to this unguarded canary.

## Execution and cleanup

After confirmation, verify the frozen plan/hash, CP ownership, five-resource absence and target/pricing binding. Generate a separate caller key and create the resources without values in plans/argv/Git. Do not reread the KongAI key. After readback/DP propagation, open a loopback-only forward to the existing Service and run the [SDK probe](../../../tests/e2e/p4/provider-probe.mjs) once:

```bash
node tests/e2e/p4/provider-probe.mjs --execute=true --base-url=http://127.0.0.1:LOCAL_FORWARD_PORT --output=/PRIVATE/NEW_PROBE_RECEIPT.json --max-requests=8
```

Supply only `E2E_PROVIDER_PROBE_CALLER_KEY` in the process environment. The probe uses the existing Guide's pinned AI SDK7.0.92/OpenAI-compatible3.0.44. It rejects non-loopback destinations, redirects, streaming, another model, excessive bodies/responses and the request cap. The only local toy function returns17 once. Persist marker/tool checks, numeric usage and safe request IDs, never raw bodies/headers/exceptions.

On success or failure, stop the forward. Bind a cleanup preview to **only the five IDs returned by this trial**, then remove them in dependency order. Never remove the CP, existing four auth resources/two secrets/Agents/namespace. Preserve partial results and never retry creation/traffic blindly. More than eight total requests needs another decision.

## Preflight evidence

Only a read-only plan and [local fixture](../../../tests/e2e/p4/provider-probe-fixture.mjs) have run. Two contracts passed: the normal five-request text/tool flow, and a one-request cap with no caller value in output. These are synthetic responses. Real canary, first secret resolution, model compatibility and measured costs await confirmation.
