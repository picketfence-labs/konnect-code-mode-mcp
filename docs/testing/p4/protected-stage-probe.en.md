# Protected S1 host probe

[日本語](protected-stage-probe.md) / [Stage ledger](stage-budget.en.md)

This explicit operator CLI exercises the dedicated protected Gateway with finite synthetic requests after approval for real Provider and Lakera traffic. It is never called by application startup and does not deliver grants to, or arm, UI or Guide Pods.

## Bounds

S1 sends four serial POSTs: a normal geography question (Tokyo), arithmetic with synthetic PII (17), a fixed toy tool call, and its result. One injection negative follows using the reserve stage. The client allows at most five POSTs, 4096 request bytes, 1024 output tokens, 65536 response bytes, 45 seconds per request and five minutes overall, with no automatic retries. The planned downstream bounds are five model and ten Lakera requests; downstream arrivals require independent observation.

The operator exclusively creates a run directory under a fixed host root and fsyncs its parent before issuance. The root is `/private/tmp/task249-stage-ledgers` on macOS and `/tmp/task249-stage-ledgers` on Linux. Config cannot select another root; concurrent or alternate-endpoint calls for the same run cannot allocate more grants. S1 and reserve allocate four requests each, retaining all eight slots and USD0.833333332 at configured prices without refunds. This is not a billing or Lakera monetary cap.

## Commands

Run from the repo root with Node22 and the existing runtime. The default only describes the scope.

```sh
node tests/e2e/p4/protected-stage-probe.mjs --describe
node --test tests/e2e/p4/protected-stage-probe.test.mjs
```

For an approved execution, create an operator-owned mode0600 JSON file containing the approved 32-character lowercase hex `run_id`, the localhost forward `endpoint`, and optional `expected_guard_status`, such as `http://127.0.0.1:18080/e2e/llm/v1/chat/completions`. Supply the dedicated caller through the existing Secret path into the host process variable `E2E_S1_CALLER_KEY`; never put its value in arguments, config, or logs. `PRIVATE_CONFIG` is the canonical absolute path to that file.

The config has the following supported fields, with the status field optional.

```json
{"endpoint":"http://127.0.0.1:18080/e2e/llm/v1/chat/completions","run_id":"<approved 32 lowercase hex characters>","expected_guard_status":400}
```

```sh
node tests/e2e/p4/protected-stage-probe.mjs --execute --config="$PRIVATE_CONFIG"
```

Do not delete or reset the run directory to repeat an execution. Close only this execution's forward afterward. Keep the dedicated CP, Pods, keys and host ledger for later stages and evidence.

## Results and cleanup

Positives require numeric usage and the fixed result. HTTP failures, transport errors and missing usage stop further sends and retain the unknown reservation. The fifth response with the predeclared status (403 when omitted) is only a rejection candidate when its fixed terminal accounting matches and all five accounting records were saved. It does not establish Lakera origin, no Provider arrival, upstream PII nonexposure, all-sink coverage, actual billing, Pod delivery, or S2/S3 acceptance.

The receipt excludes payloads, raw headers and exceptions; request IDs are represented only by SHA-256. Toy continuation messages contain only the required fixed fields after checking the assistant role, call ID, function name and arguments.

Active-grant removal directly unlinks the file and accepts only ENOENT as already absent. Accounting-save, removal, ledger-read or final-save failures independently attempt issuance stop and return a nonzero exit. A failed final receipt save leaves completeness unconfirmed. Known spend, unknown reservations and allocated slots are retained. Issuance stop does not cancel delivered grants or remote work already started.

The scope is one trusted operator on a fixed host with local POSIX storage. It does not resist manual removal or replacement of the management root, a hostile same-UID process, or duplicate execution on another host. Local tests and CI use injected fixtures without real traffic.

Choose the expected rejection status when freezing the scope against the Policy mode and acceptance criteria. Optional `expected_guard_status` accepts only 400 or 403; omission retains the previous 403 default. The inspected 2.3 RC source returns 400 for rejection_mode=none and 403 for stealth/verbose. Exact correspondence to the deployed image remains a separate check. HTTP200 cannot be configured as rejection success, and earlier HTTP200 failures remain failures.
