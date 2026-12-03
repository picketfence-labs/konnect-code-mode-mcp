# Verify the existing demo

> 日本語: [INSTRUCTIONS.md](INSTRUCTIONS.md)

After setup, verify the existing UI-to-MCP-to-API path. The [demo guide](docs/DEMO.en.md) defines presentation order, [Operations](docs/OPERATIONS.en.md) covers setup/shutdown, and [Status](docs/STATUS.en.md) defines acceptance coverage.

## 1: Check API and MCP access

When the Gateway and `minikube tunnel` are ready, check Weather health.

```bash
curl http://localhost/mock-api/health
```

```json
{"status":"ok","cities":100,"temperatures":12000}
```

Use the [baseline capture](docs/TESTING.en.md#capture-a-baseline-without-llm-calls) to check initialization and tool lists on both MCP servers. For direct API diagnosis, use the port-forward in [Weather deployment](deploy/README.en.md).

## 2: Check Konnect definitions

Source/server registration is defined in the [Operator procedure](deploy/kong-operator/README.en.md) and [Insurance setup](deploy/insurance/README.en.md). The administrator performs registration, then checks status and four meta-tools. The following images are historical UI examples, not a guarantee of current UI labels.

![Create an MCP server](assets/images/create-mcp-server.png)

![API Source](assets/images/mcp-api.png)

![Select a data plane](assets/images/selecting-dp.png)

## 3: Run business queries from the UI

Open `http://localhost/chat-ui` or `http://localhost:3000/chat-ui`. Run each Weather/Insurance prompt from the [demo guide](docs/DEMO.en.md) in a new conversation. Expected values, screenshots, and API logs are centralized in the [Weather](TEST_WORLD_WEATHER.en.md) and [Insurance](TEST_INSURANCE.en.md) cases.

![Existing Chat UI result](assets/images/chat-ui-query-result.png)

## 4: Check execution and data volume

Correlate UI tool names/results, API calls, and [Grafana logs](deploy/observability/README.en.md) in the same time window. The March aggregation processes 1,000 of 12,000 fixture records and returns a top five. UI token estimates, LLM usage, MCP/API body bytes, and cost are different metrics. Do not claim a measured token/cost comparison against non-Code-Mode execution.

Inspect actual LLM usage in the Chat UI `chat_completed` event. Per-tool display values are character-based estimates. [Status](docs/STATUS.en.md) separates acceptance of the new E2E bodies, cost, and parent-linked traces.

## 5: Diagnose failures

Follow [Operations troubleshooting](docs/OPERATIONS.en.md#common-troubleshooting-paths) through entry points, configuration, tool names, result schemas, and sandbox limits. Do not hide rejections, missing usage, or tool failures behind a successful-looking answer.

