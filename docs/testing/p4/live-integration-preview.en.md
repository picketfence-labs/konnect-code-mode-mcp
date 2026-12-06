# Preview permanent Models, guardrails, and Guide/UI integration

> 日本語: [live-integration-preview.md](live-integration-preview.md)

This proposal is dated 2026-12-06. **Only reads, declarations, a plan, and adoption dry-runs ran. Runtime changes, additional inference, and Lakera traffic are all zero.** Agree on the following stages and limits before activation. The eight-POST allowance in the [Canary result](provider-probe.en.md) is exhausted.

## Current state and intended outcome

The dedicated AI Gateway 2.3.3 is Ready with no Models or Policies. Both Guide Pods still run protocol canaries, and the regular UI uses its old path. Reuse the existing KongAI Store, Vault, Providers, and Gemini/Opus secrets.

Deliver a protected Gemini path with a stable endpoint and logical Model for the UI and both Guides, real A2A and Context Mesh calls, synthetic business golden results, UI progress/refusal/cancellation, and UI/Guide SDK bootstrap. Full production MCP/API and both-Gateway body/trace acceptance remains a subsequent [P3 integration](../p3/README.en.md).

## Fixed communication contract

UI and Guides use `/e2e/llm/v1` and logical Model `e2e-chat`; the SDK appends `/chat/completions`. Input crosses the input Sanitizer, Lakera, and Provider stages. Responses cross the output Sanitizer and then Lakera. All three stages share the dedicated DP and use loopback relays. Only the last stage calls the external LLM.

| Model | Policy | Upstream | Access and price |
|---|---|---|---|
| `e2e-chat` | `e2e-input-sanitizer`, INPUT | loopback `e2e-guard` | UI/Guide Consumers; relay price zero |
| `e2e-guard` | `e2e-lakera`, BOTH | loopback `e2e-provider` | Internal-hop Consumer only; relay price zero |
| `e2e-provider` | `e2e-output-sanitizer`, OUTPUT | KongAI `gemini/gemini-3.8-flash` | Internal-hop Consumer only; actual Provider prices |

The December 6 read confirmed `source=kongai` and unchanged Gemini binding: input US$0.75, output US$3.75, cache read US$0.075 per million tokens. Opus metadata was read; Opus inference is zero in this allowance.

Use buffered Chat Completions, no retries, at most 2048 output tokens, 64KiB request bodies, and one completion. UI and A2A stream progress over SSE. Model text appears after the full response arrives. Preserving tool/JSON structure and business identifiers is a prerequisite.

Propose the non-X-prefixed caller header `E2E-Runtime-Key` to keep credentials out of Sanitizer RPC forwarding; verify this behavior on the selected release. UI, each Guide, and the internal hop have separate Consumers and keys. Only the relay receives the Vault-backed hop key. Reject ordinary callers at both internal stages. Gateway ACLs do not establish Pod-level network isolation.

Only the UI Consumer can call the A2A registrations. Guides use the restricted mixed Context Mesh Server and separate LLM/MCP authentication. Do not supply management PATs or KongAI/Lakera keys to Agent Pods or the browser. Leave generated MCP code unchanged.

## Concrete changes

The [declaration template](preview/e2e-live-runtime.yaml.template) produced a saved plan with **21 CREATE and zero UPDATE/DELETE**. The [safe summary](preview/runtime-plan-summary.json) contains resource types and refs. Planning does not prove CP acceptance or DP Policy effects.

| New Konnect resource | Count | Purpose |
|---|---:|---|
| Model | 3 | Stable entry, Lakera stage, Provider/output Sanitizer stage |
| Policy | 3 | Input Sanitizer, output Sanitizer, Lakera; global=false |
| Auth Strategy | 1 | Header-only key auth; hide caller credentials upstream |
| Consumer / Credential | 4 each | UI, Insurance Guide, Weather Guide, internal hop |
| Consumer Group | 3 | Runtime callers, UI only, internal hop only |
| Provider | 1 | Same-DP loopback relay |
| Config Store secret | 2 | New hop key and Lakera key in the existing Store |

Both existing Agents have `managed_by=null`. CLI1.30 adoption dry-runs proposed only namespace/tool/version metadata on those two IDs. Adoption has not run. Then use the [Agent template](preview/e2e-live-agents.yaml.template) to update UI-only authentication/ACL and display name/phase. **The full two-UPDATE plan is blocked by ownership checks and has not succeeded.** Keep registrations and IDs; do not adopt other Gateways.

| Kubernetes/source proposal | Count and effect |
|---|---|
| PII service | 3 CREATE: dedicated Deployment, ClusterIP Service, NLP ConfigMap |
| Runtime Secrets | 3 CREATE: one UI Secret in `demo`, two Guide Secrets in the dedicated namespace |
| Guide Deployments | UPDATE2: verified ghcr digest, live mode, fixed Model/MCP endpoints, Secret references |
| UI Deployment | UPDATE1: ghcr digest, OpenAI-compatible/A2A mode, fixed Model, Secret references |
| UI/Guide source | Explicit Node SDK/exporter bootstrap, allowlist attributes, request counters, delegation limits, and budget rejection |
| Observability | Protected emitters and trace context to existing Alloy; no raw body stdout/tailing |

Kubernetes totals are proposed six CREATE and three Deployment UPDATE. Image builds/pushes, actual Secret values, final manifests, and server dry-runs are pending. Preserve the UI Service/Route and `http://localhost/chat-ui`. Switch the regular UI last.

Pin official `kong/ai-pii-service:v0.3.1-ja` to index digest `sha256:09dcc6aecd13d6e9c2314d1a9316307141c8dd109c4c0ed38328ced3c3920fe5`. Linux/arm64 is available; the compressed image is about 1.45GB. Propose one worker, 250m/1 CPU and 1Gi/2Gi memory requests/limits, using the bundled Japanese NLP model. Do not allow startup model downloads. Compatibility, health, and non-root operation are unverified.

## Stages and test counts

Advance only after the preceding stage passes. S1 counts ingress POSTs; S2/S3 count business operations and separately budget the model calls behind them.

| Stage | Operations and acceptance | Gemini maximum | Lakera maximum |
|---|---|---:|---:|
| S0 | 16 local cases: ordering, input/output PII, structured tools, success/refusal/timeouts, body limits, bypass denial, header/key/log protection, budget rejection | 0 | 0 live; stub guard only |
| S1 | Nine Gateway POSTs: plain1, synthetic PII1, toy tool round trip2, injection1, missing/wrong key2, internal-stage bypass2; real classifiers | 4 | 9 |
| S2 | Four direct Guide tasks: one-city Weather, Top5, Insurance aggregates, nonpersistent simulation; six steps per task | 24 | 48 |
| S3 | Four UI conversations: Weather, Insurance, both Guides, cancellation; four UI steps plus six steps per Guide | 64 | 128 |
| Fix reserve | Explicit case selection, at most four model requests within eight shared S1/fix slots, no automatic retries | 4 | 8 |
| Total | Do not transfer stage allocations without a new decision | **96** | **193 within a 200-call allowance** |

The injection case expects zero Provider calls. If Lakera allows it, stop and count the unexpected call. Reserve eight model calls for S1 and fixes combined so failures cannot increase the total allowance.

Limit each role to one delegation per UI conversation, two in total. Four UI steps alone do not bound multiple tool calls or repeated delegations. Allocate UI16, Insurance36, Weather36, and S1/fixes8, totaling96. Pin process counters, run ledger, and Pod UIDs. A Pod/process restart stops the trial; never silently reset counters. Concurrency is one.

Cancellation does not guarantee downstream termination or avoid charges. Count dispatched calls and reserve in-flight cost. Only GETs and nonpersistent simulation are allowed. Confirm actual runner repetition/time limits for Weather Top5; do not patch generated code to bypass them.

## Cost allowance and stop conditions

Propose **up to US$10 for KongAI Gemini and 200 Lakera calls within the existing agreement**. No new contract or paid quota expansion. At assumed averages of 8000 input and 1000 output tokens across96 requests, configured Gemini prices yield US$0.936. This is an assumption, not an observed invoice. Do not assume cache savings.

Track usage, actual targets, and prices per request. Unknown usage still consumes request budget. Enforce64KiB bodies,2048 output tokens, retry0, and conservative in-flight reservations. Stop new sends on changed price/target/input bounds, unknown usage,401/429/5xx, unavailable classifiers, failed detection, or original PII/key exposure. A configured-price stopping allowance is not a Provider billing hard cap; reconcile invoices separately.

Lakera key source, project, remaining quota, and pricing are unresolved. No LAKERA environment variable is present in this session. Do not start S1 until supply metadata and permission for200 calls in the existing allowance are confirmed. US$10 is not a verified total including Lakera. Never request secret values in chat.

Set both relay prices to zero and price only the Provider stage. Repeated usage across three events must not become triple cost. The Provider Consumer is the internal hop, so join entry Consumers to Provider events through run/trace context for role attribution. Native Consumer views alone do not prove it.

## Impact and rollback

Two extra local hops and real classifier latency are added. Tool/schema corruption, changed business values/city names, and body-limit failures are test failures. Synthetic PII success does not prove universal coverage. LLM Policies do not directly protect A2A/MCP/API bodies; validate aggregation, access, and protected logs at those boundaries.

The December6 node has4CPU/about9.7GiB,2494Mi memory requests and9850Mi limits, Ready/MemoryPressure=false. Actual use is unavailable because the Metrics API is absent. Adding the PII service yields3518Mi requests and11898Mi total limits, about120%. Test at concurrency1 and stop on insufficient memory/OOM. VM expansion or shrinking existing workloads is excluded.

Restore the saved UI image/env, return both Guides to canary mode, disable new Models, and stop the new caller keys. Restore saved Agent access/display settings and remove only the created IDs in dependency order when needed. Keep the CP, existing Store/Vault/Providers, KongAI secrets, shared Gateway, Operators/CRDs, business APIs, old MCPs, Loki, and Grafana. Do not promise automatic removal of adopted metadata.

## Checks before activation

1. After limited Agent adoption, generate and inspect the two-UPDATE saved plan. Only dry-runs exist now.
2. Confirm Lakera supply/allowance, fixed PII-service compatibility, and generated-runner repetition limits.
3. Implement and test SDK bootstrap, send counters, budget reservations, and delegation limits with fixed Node/images.
4. Pin ghcr digests and final PII manifests; complete Kubernetes server dry-run, diffs, and rollback.
5. Apply and send only after agreement on the concrete diff and plan hash. This proposal is not runtime acceptance.

## Evidence and reading order

Read [P4](README.en.md), [runtime contracts](model-runtime.en.md), [Canary](provider-probe.en.md), [P3](../p3/README.en.md), and the [safe plan summary](preview/runtime-plan-summary.json). Keep original plans, adoption dry-runs, and live binding metadata in the management Project, excluding IDs/credentials from the public repo.

Primary references are [AI PII Sanitizer](https://developer.konghq.com/plugins/ai-sanitizer/), the [fixed PII image](https://hub.docker.com/r/kong/ai-pii-service/tags?name=v0.3.1-ja), and installed CLI1.30.0 help/schema. Do not equate the public Plugin page's3.x versions with AI Gateway2.3.3. Prove selected-release behavior inS0/S1; a successful21-CREATE plan does not prove Policy execution.
