# Testing and evidence

> 日本語: [TESTING.md](README.md)

Distinguish Pod status, API health, MCP handshakes, tool execution, real LLM calls, and UI demonstrations. Each proves a different layer. See [Status](STATUS.en.md) for dates and coverage.

## Choose a test perspective and its results

| Perspective | Procedure | Results/status |
|---|---|---|
| Existing UI to MCP to API | [INSTRUCTIONS](INSTRUCTIONS.en.md) | [STATUS](STATUS.en.md) |
| Weather aggregation and sandbox | [Weather cases](scenarios/TEST_WORLD_WEATHER.en.md), [isolation tests](code-mode/CODE_MODE_LOCAL_TEST.en.md) | Expected tables, screenshots, logs in the cases |
| Insurance joins and simulation | [Insurance cases](scenarios/TEST_INSURANCE.en.md) | [Historical evidence](evidence/insurance-2026-09-29/README.md) |
| New E2E feasibility, rejection, trace | [P1 entry](p1/README.en.md) | [P1 results](p1/p1-results.en.md) |
| Protected bodies, Loki/Tempo storage and native SDK traces | [P3 procedure](p3/README.en.md) | [P3 results](evidence/p3-2026-12-04/README.en.md) |
| Guide A2A versions, canary and registration preview | [P4 procedure](p4/README.en.md) | [P4 results](evidence/p4-2026-12-04/README.en.md) |
| Setup, stop, and resume | [OPERATIONS](OPERATIONS.en.md), [setup](setup/) | [Latest live checks](evidence/live-2026-12-03/README.en.md) |
| Evidence storage | [Evidence index](evidence/README.en.md) | Separate public summaries and private receipts |
| Failure/recovery investigation | [Troubleshooting](troubleshooting-log.md) | Dated history |

The remaining sections describe the validation approach. Select the perspective you need and read its results and versions together.

## Check the existing demo

1. Use [INSTRUCTIONS](INSTRUCTIONS.en.md) to check Weather health and both MCP servers.
2. Run prompts and compare expected tables in [Weather](scenarios/TEST_WORLD_WEATHER.en.md) and [Insurance](scenarios/TEST_INSURANCE.en.md).
3. Correlate UI tool history, API results, and legacy logs in the same time window.
4. Do not count earlier cases as acceptance of new A2A, protection, or tracing.

## Capture a baseline without LLM calls

From the repository root, choose a new output path. The baseline script on this branch never overwrites evidence. Its default mode reads only local fixtures and file hashes.

```bash
python3 scripts/e2e_baseline.py --output docs/testing/evidence/local/baseline-offline-01.json
```

When Minikube and localhost access are ready, also capture metadata, API health, MCP initialization, and tool lists. This does not call an LLM or `tools/call`.

```bash
python3 scripts/e2e_baseline.py --live --output docs/testing/evidence/local/baseline-live-01.json
```

A successful live capture passes five checks, reports 100 cities/12,000 temperatures, and finds four meta-tools on each MCP server. Review environment identifiers before publishing metadata. This does not prove a full clean-clone rebuild.

## Read the bounded E2E probes

Use the [E2E entry](p1/README.en.md) and [P1 results](p1/p1-results.en.md) to inspect Proxy/direct equivalence, directional guards, real MCP-to-HTTP parent links, and SDK admission. Distinguish classifier stubs from SaaS and a metadata sink from Tempo. Confirm scope and cleanup before running probes that mutate test resources.

## Record enough evidence

Record case ID, versions/digests, fixtures, expected and actual results, call counts, pass/fail/not-run, and cleanup/residual checks. For traces, check the trace ID and actual parent. For cost, check model, usage, attribution, and duplication. Do not copy original PII or credentials into documentation or evidence.

## After changing documentation

```bash
python3 scripts/check_docs.py --links --pairs
```

Keep Japanese/English navigation, headings, and command blocks aligned. Save diagram JSON IR/HTML/PNG and wrap Markdown images with the corresponding Pages URL. Separately check real clicks, Viewer interaction, and deployed byte identity.

## P2 Operator preview

- [P2 Operator preview, G2 and backout](p2/README.en.md)
