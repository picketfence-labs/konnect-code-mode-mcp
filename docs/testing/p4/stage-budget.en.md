# Stage ledger and grant issuance

[日本語](stage-budget.md) / [S0 harness](s0-harness.en.md)

## Implementation scope

The ledger durably reserves the entire grant ceiling before a send can be armed. The v2 application profile keeps the same Pod/process, instance ID, and counters across stages, enforcing both role-wide and per-stage limits. Legacy v1 behavior remains the default. Select the new profile with `E2E_VALIDATION_STAGE_LEDGER=1`; the process stays disarmed until a matching grant is delivered.

`shared/validation-stage-ledger.mjs` owns host-operator allocation and file issuance, `shared/runtime-controls.mjs` owns transport limits, and `scripts/e2e_p4_stage_grant.mjs` exposes explicit operations. The CLI makes no network calls or Pod writes. Application startup does not initialize the ledger or issue grants.

## Fixed limits and accounting meaning

| Stage | Roles and request allowances |
|---|---|
| S0 | No real-model grant allocation |
| S1 | probe:4 |
| S2 | insurance:12, weather:12 |
| S3 | ui:16, insurance:24, weather:24 |
| reserve | probe:4 |

Role totals are ui:16, insurance:36, weather:36, and probe:8:96 requests overall. The configured-price US$10 allowance is divided proportionally, rounding stage ceilings down. The ledger tracks maximum authorized allocations, not actual usage or invoices. Unused, canceled, and uncertain allocations are not refunded within a run. Existing accounting events and transport reservations handle observed usage and unknown charges. This does not add a provider billing hard cap.

Probe progresses S1→reserve, Guides progress S2→S3, and UI uses S3 only. A later grant binds to the same live instance's idle checkpoint:attempts/spent/reserved/stopped/stage. Pod/process changes, duplicate or skipped stages, and continuation with stopped or outstanding reservations are refused. Role counters never reset; stage deltas are checked separately.

## Operator inputs and commands

For staged v2, set `E2E_VALIDATION_STATE_DIRECTORY` to a canonical absolute process directory and `E2E_VALIDATION_GRANT_FILE` to `active-grant.json` within it. Its parent must be an existing volume writable by the application UID. Startup creates the process directory exclusively with mode0700. Existing directories, unsafe ownership/mode, symlinks or write failures stop the runtime instead of resetting it on restart. This is source preparation; no live volume/env change has been applied. Legacy v1 behavior is unchanged.

The mode0600 `state.json` contains fixed diagnostic fields: descriptor, checkpoint, sequence and idle. Atomic rename/fsync publishes startup and before/after-send states; concurrent activity remains idle=false. A visible file is not issuance authority: rename can succeed before directory fsync fails, leaving an apparently idle file after the runtime stopped.

For each runtime grant, the trusted operator must quiesce input, verify the same live Pod/container, image and process/instance, and obtain `budget.runtimeHandoff(nonce)` from that process for a fresh32-hex host nonce. The result is created only after the whole publish succeeds and binds that nonce to the instance, sequence and state digest. Supply that handoff as `GRANT_REQUEST_FILE` with `--handoff-nonce HANDOFF_NONCE`. The CLI rejects a raw state file, wrong nonce, changed digest and busy/stopped/reserved state. Do not reuse a cached handoff. The existing manual descriptor/checkpoint input remains for the trusted host workflow, not as proof that a runtime publish succeeded. The handoff JSON is not an authentication signature against the operator or same-UID code. The in-process API is implemented; a verified Pod-side request/delivery bridge is still pending.

Process liveness and continued idleness after the handoff require operator coordination. The transport also checks actual counters/checkpoints at stage activation; never reset state to bypass a race.

Existing UI `instrumentation.ts` initializes the budget on a2a startup; Guide initializes it on live startup. Staged v2 emits terminal accounting for success, HTTP failure, exception and unknown usage using fixed fields and validated trace IDs only. Optional trace acquisition/property errors fall back to empty trace fields so they cannot suppress the fixed event; actual log-output failure still stops new sends. Checkpoint write failure stops new sends without undoing known spend or unknown reservations. It does not prove remote cancellation or revoke a delivered grant.

Run from the repository root. `LEDGER_DIRECTORY` is an operator-owned mode0700 canonical absolute path, and `RUN_ID` is the same run's 32-character hexadecimal ID. Do not move or recreate this directory during a run. `GRANT_REQUEST_FILE` is mode0600 JSON containing only the actual process's v2 `descriptor` and idle `checkpoint`. Verify the live source; do not invent Pod UID, instance ID, prices, or quotas. The CLI does not authenticate the human or Pod origin of arbitrary JSON.

`GRANT_EXPIRES_AT_MS` is an epoch-millisecond deadline in the future, at most two hours away. The example issues Weather's first S2 allocation. init/issue/stop do not write without `--execute`; snapshot is read-only.

```sh
node scripts/e2e_p4_stage_grant.mjs init --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --execute
node scripts/e2e_p4_stage_grant.mjs issue --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --request-file "$GRANT_REQUEST_FILE" --grant-file "$LEDGER_DIRECTORY/grant-S2-weather.json" --stage S2 --expires-at "$GRANT_EXPIRES_AT_MS" --execute
node scripts/e2e_p4_stage_grant.mjs snapshot --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID"
node scripts/e2e_p4_stage_grant.mjs stop --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --execute
```

Grants are issued only to `grant-*.json` inside the same private directory. The allocation and digest are persisted with fsync/atomic rename before a mode0600 grant is created. An origin marker and exclusive lock prevent automatic initialization/retry from hiding missing state or ambiguous completion. An uncertain write retains its allocation and stops issuance. No automatic recovery deletes locks, restores an older snapshot, or reuses the run ID under another root.

Pod delivery is a separate operation owned by the existing workload writer. Verify the live Pod/process and receiving file's UID/mode/digest, then deliver an application-owned 400/600 file. New images, volumes, environment flags, and permanent Pod delivery are not applied or accepted here. `stop` prevents new host issuance. It does not revoke delivered grants or cancel in-flight/remote work; remove receiving files and verify process shutdown separately.

This file ledger targets a trusted single operator on a local POSIX filesystem. It does not protect against NFS behavior, a hostile same-UID process, or an operator deleting the whole managed root or restoring arbitrary snapshots. Applications are not granted write access to the host ledger.

## S0-16 and verification

S0-16 creates a temporary host-client v2 transport and exhausts an S1-sized stage allowance using four local Responses with no network calls. Only the next request targets the real Gateway; `validation_stage_request_limit` must refuse it before fetch. This does not activate the existing UI/Guides or live S1–S3. The ledger retains allocation of 4 and is stopped; the active grant is removed.

The dedicated real Gateway/CP16/Kubernetes7 setup confirmed zero sends and zero PII/Guard/Provider arrivals, followed by scoped teardown and Gateway restoration. No HTTP response or new Gateway log/trace is generated. These planes remain unexercised rather than being marked leak-check PASS. Missing observations do not become full S0 acceptance.

All 40 Node conditions—24 legacy plus 16 stage conditions—passed on host 23.6.1 and fixed Guide-image Node 22.23.5/UID10001/read-only/network none. All 97 Python P4 conditions passed in the repository layout. The initial flat candidate copy produced three relative-path errors, and moving the concurrency test exposed one dynamic-import path error. Both were fixed and rechecked in the correct layout without weakening refusal conditions.

## Ambiguous counts and independent cleanup

Active-grant removal calls unlink directly and accepts only `ENOENT` as prior absence. Search-permission and other I/O failures do not establish successful removal. If the child returns a structured FAIL for the same run, the parent projects only the two `budget_cleanup` results after validating schema, run ID and fixed enums. Overall failure and unknown Gateway sends remain unchanged; free-form child details and raw exceptions are not copied.

A child timeout, unreadable stdout or invalid count report after launch leaves Gateway sends `UNCONFIRMED`. Zero is established only after validating the count report for the same run. Issuance stop and active-grant removal are attempted independently and reported as `cleanup.ledger_stop` and `cleanup.active_grant_removal`. A stop failure cannot skip removal, and one successful action cannot hide failure of the other. Non-inference regression checks verify this repair; earlier live receipts remain unchanged.

## Acceptance and remaining scope

These are implementation-author checks. Independent review, complete sink routing/sampling/retention, deployed UI/Guide v2 profiles/images/grant delivery, real Provider/Guard traffic, and business acceptance remain. The host-client result does not prove Pod delivery, real LLM behavior, or complete S0 acceptance. Keep live disarmed and Search deferred.
