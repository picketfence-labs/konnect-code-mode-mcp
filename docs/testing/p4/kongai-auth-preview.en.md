# Manage KongAI authentication declaratively

> 日本語: [kongai-auth-preview.md](kongai-auth-preview.md)

One Store, one Vault and two Providers were created and read back under the dedicated Konnect CP `agent-mcp-e2e-demo`. No CP/automatic-license/Model/Pod/shared-Gateway change or real LLM/Lakera call occurred. **Two secrets were populated declaratively from the existing shared Virtual Key; post-plan is zero.** Return to [P4](README.en.md).

## Declaration ownership

| Source | Managed resources |
|---|---|
| [`e2e-kongai-store.yaml`](../../../config/konnect/e2e-kongai-store.yaml) | Store `e2e-kongai`, display name `E2E-KongAI-credentials` |
| [`e2e-kongai-auth.yaml`](../../../config/konnect/e2e-kongai-auth.yaml) | Konnect Vault and Gemini/Opus Providers; complete X-API-Key values are Vault references |
| [`e2e-kongai-secrets.yaml`](../../../config/konnect/e2e-kongai-secrets.yaml) | `gemini-api-key` and `opus-api-key` with deferred `!secret` environment sources |
| [`e2e_p4_kongai_secrets.py`](../../../scripts/e2e_p4_kongai_secrets.py) | Bind the dedicated CP/Store/namespace, then plan/create only those two secrets. Reject updates, deletes and other resources |

Never place values in Git, Chat, plans, receipts or CLI arguments. kongctl resolves [deferred secrets](https://developer.konghq.com/kongctl/declarative/secrets/) just before execution. Existing Store/Provider values are not returned by the API. Supply initial values through the two environment variables or explicitly provided owner-only0600/0400 raw-key files. The helper never searches credential stores/DP caches or modifies source files.

Keep [automatic Konnect licensing](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license). Both DPs are Ready in Konnect mode/data_plane without added static-license env/file mounts. KongAI keys are separate Provider authentication. Never pass management PATs to Models/Agents.

## Pin the CLI

Pass an explicit path to kongctl **1.30.0**. Do not change the machine-wide CLI. Verify the appropriate OS/arch asset against the [official release checksums](https://github.com/Kong/kongctl/releases/tag/v1.30.0). The verified darwin arm64 ZIP SHA-256 is `e36218ab3f63850a558ad3cd0a07e09c5352b5c7d199ed84696f6d9afc1d751c`; it does not verify another architecture.

Version1.13 lacks secret declarations and reported three reference-marker/masked-auth differences. For1.30, dry-run and complete the original project ownership metadata on only the newly created Vault/two Providers. No configuration/credential/shared-resource change was made. The Store/Vault/Provider post-plan has zero changes. New environments should use the same CLI from initial creation.

## Plan without key values

Run from the repo root. Replace the IDs with your dedicated CP/Store metadata and the CLI path with your verified binary. Use a new private output directory outside Git. No key input is required for planning.

```bash
python3 scripts/e2e_p4_kongai_secrets.py --kongctl /PATH/TO/kongctl --gateway-id GATEWAY_ID --store-id STORE_ID --output-dir /private/tmp/NEW_SECRET_PLAN
```

The helper loads only `e2e-ai-gateway.yaml`, the Store and secret declarations. Vault/Provider/Agent/Model updates are outside this operation. The plan contains at most two creates and deferred names `E2E_KONGAI_GEMINI_API_KEY`/`E2E_KONGAI_OPUS_API_KEY`, without their values.

## Supply initial keys and populate the Store

Keep key files outside Git, containing one raw UTF-8 key plus an optional trailing newline. No Bearer prefix, JSON or multiple lines. Alternatively supply the two variables to the execution process. All input is checked before the first write to the official US API. Use one file for both flags only after confirming that the key permits both Models.

For the confirmed scope/input, use:

```bash
python3 scripts/e2e_p4_kongai_secrets.py --kongctl /PATH/TO/kongctl --gateway-id GATEWAY_ID --store-id STORE_ID --output-dir /private/tmp/NEW_SECRET_APPLY --apply --gemini-key-file /PRIVATE/GEMINI_KEY_FILE --opus-key-file /PRIVATE/OPUS_KEY_FILE
```

Values enter only the CLI environment. Existing secrets are not rotated. Additional updates/deletes or a different Store/CP stop execution. API failures/partial success are not retried. Keep a metadata-only receipt; extract only counts from the transient execution report, then remove it. Never delete the user's source files. Finish with a zero-change post-plan. New key issuance, rotation and real Provider traffic/cost are outside this helper.

## Verified and pending

- Approved plan `23fd5dee…` created four resources. Store/Vault IDs, Provider metadata and normal UI/both Guide Cards200 passed.
- A real secret plan with values unset contains CREATE2/UPDATE/DELETE0 and only deferred variable names. After source verification, both creates and a zero-change post-plan passed.
- Seven tests cover scope/rotation/literal/symlink/mode/input failures, fake-CLI application/post-plan0 and absence of values in plans/receipts/output. These do not prove real-key population or KongAI compatibility.
- See the [application/declarative summary](../evidence/p4-2026-12-04/kongai-auth-apply-20261205.json). The [original plan](../evidence/p4-2026-12-04/kongai-auth-plan-20261205.json) remains history.

Codex populated the initial keys through these declarations/helper after locating the shared key from the earlier BuildAI/KongAI migration record and verifying owner/ID/Principal/mode. The original key was neither changed nor reissued. A second apply without key input made zero changes. New environments supply a confirmed initial source. Complete the subsequent Model/three-stage-guard/caller-auth and traffic/cost preview separately. Populating keys does not start inference. Removal/rotation requires a new preview after checking references and secret retention.
