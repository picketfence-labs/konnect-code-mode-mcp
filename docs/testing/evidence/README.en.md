# Evidence layout

> 日本語: [README.md](README.md)

Start with [test perspectives and procedures](../README.en.md), then inspect results here.

| Location | Contents and visibility |
|---|---|
| [insurance-2026-09-29](insurance-2026-09-29/README.md) | Historical Insurance answers and logs using synthetic data |
| [live-2026-12-03](live-2026-12-03/README.en.md) | Safe summary of live environment checks and the deployed SDK canary |
| `local/` | Output captured in your environment; ignored by Git |
| `e2e-p0-*`, `e2e-p1-*` | Legacy local environment receipts, ignored by Git and separate from public summaries |

Public summaries record cases, versions, expected/actual results, pass/fail, and scope. Exclude credentials, original PII, concrete management IDs, and raw environment payloads. A public summary does not imply independent reproducibility of evidence that requires private receipts.
