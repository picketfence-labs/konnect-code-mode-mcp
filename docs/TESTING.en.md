# Testing and evidence

> 日本語: [TESTING.md](TESTING.md)

Distinguish Pod status, API health, MCP handshakes, tool execution, real LLM calls, and UI demonstrations. Each proves a different layer. See [Status](STATUS.en.md) for dates and coverage.

## Check the existing demo

1. Use [INSTRUCTIONS](../INSTRUCTIONS.en.md) to check Weather health and both MCP servers.
2. Run prompts and compare expected tables in [Weather](../TEST_WORLD_WEATHER.en.md) and [Insurance](../TEST_INSURANCE.en.md).
3. Correlate UI tool history, API results, and legacy logs in the same time window.
4. Do not count earlier cases as acceptance of new A2A, protection, or tracing.

## Capture a baseline without LLM calls

From the repository root, choose a new output path. The baseline script on this branch never overwrites evidence. Its default mode reads only local fixtures and file hashes.

```bash
python3 scripts/e2e_baseline.py --output .local/evidence/baseline-offline-01.json
```

When Minikube and localhost access are ready, also capture metadata, API health, MCP initialization, and tool lists. This does not call an LLM or `tools/call`.

```bash
python3 scripts/e2e_baseline.py --live --output .local/evidence/baseline-live-01.json
```

A successful live capture passes five checks, reports 100 cities/12,000 temperatures, and finds four meta-tools on each MCP server. Review environment identifiers before publishing metadata. This does not prove a full clean-clone rebuild.

## Read the bounded E2E probes

Use the [E2E entry](e2e/README.en.md) and [P1 results](e2e/p1-results.en.md) to inspect Proxy/direct equivalence, directional guards, real MCP-to-HTTP parent links, and SDK admission. Distinguish classifier stubs from SaaS and a metadata sink from Tempo. Confirm scope and cleanup before running probes that mutate test resources.

## Record enough evidence

Record case ID, versions/digests, fixtures, expected and actual results, call counts, pass/fail/not-run, and cleanup/residual checks. For traces, check the trace ID and actual parent. For cost, check model, usage, attribution, and duplication. Do not copy original PII or credentials into documentation or evidence.

## After changing documentation

```bash
python3 scripts/check_docs.py --links --pairs
```

Keep Japanese/English navigation, headings, and command blocks aligned. Save diagram JSON IR/HTML/PNG and wrap Markdown images with the corresponding Pages URL. Separately check real clicks, Viewer interaction, and deployed byte identity.

