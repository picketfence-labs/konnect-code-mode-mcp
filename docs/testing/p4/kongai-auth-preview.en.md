# Prepare Konnect-managed KongAI authentication

> 日本語: [kongai-auth-preview.md](kongai-auth-preview.md)

The dedicated `agent-mcp-e2e-demo` CP already exists in Konnect. This preview adds credential references beneath it without recreating the CP. **CREATE4,UPDATE/DELETE0; not applied.** Return to [P4](README.en.md).

## CP, licensing and model credentials

| Item | Provisioning and current state |
|---|---|
| Management plane | Existing Konnect CP; keep both data planes in the same Minikube |
| DP license | Automatically inherited from Konnect. Both DPs are Ready, in Konnect mode/data_plane, without added static license env/files |
| Model authentication | Proposed dedicated Konnect Config Store, referenced through AI Vault by the Providers. Key values have not been populated |

[Konnect licensing](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license) is automatically inherited by connected DPs. Calling KongAI also requires the Provider's X-API-Key. Do not extract the license for Provider authentication or pass management PATs to models/Agents. License expiry/renewal timing has not been tested.

## Four-resource preview

| Resource | Name and configuration |
|---|---|
| One Config Store | `e2e-kongai`, initially empty |
| One AI Vault | `e2e-kongai`, type=konnect, with a `!ref` to the Store ID |
| One Gemini Provider | `e2e-kongai-openai`, type=openai, X-API-Key=`{vault://e2e-kongai/gemini-api-key}` |
| One Opus Provider | `e2e-kongai-anthropic`, type=anthropic, X-API-Key=`{vault://e2e-kongai/opus-api-key}` |

The source is [`config/konnect/e2e-kongai-auth.yaml`](../../../config/konnect/e2e-kongai-auth.yaml). Types/header names match the existing KongAI Providers; key values were not copied. The complete header value is a Vault reference, as required by the [AI Vault contract](https://developer.konghq.com/ai-gateway/entities/ai-vault/).

No Model/Policy/caller credential, CP/certificate/license, Pod/existing UI or shared Gateway change is included. With no Models yet, these four resources do not activate inference. No real KongAI/Lakera request or new paid subscription is included. See the [safe saved-plan summary](../evidence/p4-2026-12-04/kongai-auth-plan-20261205.json). Full management IDs stay in the private Project record.

## Apply and populate credentials

1. Verify the existing CP owner and the four-CREATE saved plan/hash. Apply that exact plan only after conversation confirmation, then read back IDs and Store/Vault/Provider references. Do not adopt shared resources.
2. The environment owner populates `gemini-api-key` and `opus-api-key` in this Store through an authorized Konnect operation. Use the same value only if the key is confirmed to permit both Models. Never put values in Chat/Git. Secret reads/writes are excluded from this preview.
3. Verify references without retrieving secret values. Complete the real Model/three-stage guard/caller-auth and traffic/cost preview before confirming the first inference probe.

Installed kongctl1.13.0 can plan these Store/Vault/Provider resources but exposes no Config Store secret declarative field. Do not execute newer Web examples blindly. Confirm the owner's key-input path. Specific Konnect UI labels/forms have not been inspected; this is not an agent-driven UI procedure.

The first plan stopped because a Config Store display_name cannot contain spaces. `E2E-KongAI-credentials` fixed the same four-resource preview. Application, runtime secret resolution and inference compatibility remain unverified.

## Rollback

Nothing has been applied. If the new resources are later unnecessary, verify ownership and preview removal of the two Providers, Vault and empty Store in that order. Once keys or Model references exist, reassess reference/secret retention first. Existing CP, two Agents, shared Store/Providers and licensing remain outside removal scope.
