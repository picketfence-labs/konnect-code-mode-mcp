# Demo walkthrough and prompts

> 日本語: [DEMO.md](DEMO.md)

Use this walkthrough to present the existing direct-MCP demo to readers learning Context Mesh and Code Mode. See [Operations](testing/OPERATIONS.en.md) for setup, [Testing](testing/README.en.md) for pass criteria, and [Status](testing/STATUS.en.md) for the extension.

## Before presenting

Check model access, both existing MCP servers, API health, and the UI entry. Start a new conversation so previous tool results are not reused. Use the fixed synthetic fixtures and no real personal information.

## 1: Explain the system

Use the overview in [Architecture](ARCHITECTURE.en.md): Konnect defines and generates, while local runtimes execute. The existing path demonstrated today is UI to MCP to API. Present A2A, three-stage guards, and complete telemetry separately as the adopted extension design.

## 2: Aggregate Weather data

Prompt: **過去10年の3月の平均気温Top5を教えてください。** (Show the top five cities by average March temperature over ten years.)

Observe `list_tools`, `get_schema`, and `execute`, followed by a result containing city names and means. The sandbox fetches March records for 100 cities and ten years, calculates means, sorts, and selects five. The fixture covers 2016 through 2025. Expected tables are in [Weather checks](testing/scenarios/TEST_WORLD_WEATHER.en.md).

## 3: Join Insurance APIs

Try each prompt in a new conversation.

- **商品ごとに申込件数と成立した契約件数を集計し、成立率の高い順に上位5商品を示してください。申込と契約は別のAPIから取得してください。** (Rank products by application-to-policy conversion.)
- **ステータスが「支払済」の保険金請求だけを対象に、支払額を商品別に合計し、上位5商品を示してください。請求対象の契約から商品を特定してください。** (Rank products by paid claims, joining policies to products.)
- **既存契約の保険料ではなく、新規の自動車保険PRD-002を1990-01-01生・補償額300万円で試算し、月額と年額を教えてください。** (Simulate the specified synthetic premium.)

Observe discovery and paging across applications, policies, products, and claims. The simulation must use its non-mutating calculation tool rather than a stored policy premium. Use [Insurance checks](testing/scenarios/TEST_INSURANCE.en.md) for expected results.

The existing UI requests read-only and simulation operations through its prompt. The APIs also expose write tools, so do not describe this as enforced authorization. Show aggregate values rather than individual customer rows.

## 4: Inspect what happened

Correlate UI tool activity, [legacy Grafana logs](testing/setup/observability/README.en.md), and API calls in the same time window. Per-tool input/output tokens shown in the UI are character-based estimates. Explain them separately from actual LLM usage, prices, and complete traces.

## 5: Extension acceptance status

Task249's fixed P4 cases were accepted across two runs. The first run passed four S2 cases and the single-role Weather and Insurance UI conversations; the continuation passed the both-role and cancellation UI conversations. The earlier six cases were not replayed. All P4 cleanup checks passed, and the dedicated Policy was restored and read back after temporary disablement. Lakera tests were skipped at the user's direction; the Lakera Project UI was not checked. This does not establish general PII, all-sink, or invoice coverage.

The fixed conversations for both roles passed with Opus and Gemini. A Guide image repair occurred between those runs, so Gemini→Opus→Gemini with unchanged code, environment, and images and the user's demo rerun remain pending. Do not present the full extension as a completed live demonstration until those are complete. See [remaining acceptance checks](testing/STATUS.en.md#remaining-acceptance-checks).

Name the targets in the future demo: Chat UI conversation logic delegates insurance to Insurance Guide and weather to Weather Guide over A2A. Do not present the two as one Agent B. Users should follow the question, progress, result, or failure in one screen, then inspect MCP/API/LLM activity from the selected Guide Task. UI and Agent changes are allowed when needed.
