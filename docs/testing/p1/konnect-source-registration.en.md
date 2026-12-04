# P1: Konnect Source and mixed MCP Server registration inputs

> Japanese (authoritative): [konnect-source-registration.md](konnect-source-registration.md)

Standard Gateway MCP Proxy and SDK canaries passed actual traffic checks. Next, register two Context Mesh resources.
The user owns UI registration under [existing deployment Step 4](../setup/kong-operator/README.en.md); Codex owns subsequent connectivity and G1 evidence.

## Registration target

| Field | Value |
|---|---|
| Organization / region | `YOUR_ORGANIZATION` / US |
| Existing control plane | `YOUR_CONTROL_PLANE_NAME` |
| CP ID | `YOUR_CONTROL_PLANE_ID` |
| Product area | Context Mesh Sources / MCP Servers |

Select the existing control plane. P1 does not create a new control plane or contract.

## 1: Add one remote MCP Source

| Input | Value |
|---|---|
| Source name | `agent-mcp-e2e-weather-proxy-p1` |
| Source type | MCP / remote MCP URL option |
| URL | `http://GATEWAY_SERVICE.GATEWAY_NAMESPACE.svc.cluster.local/mcp/e2e-weather-proxy-canary` |
| Upstream auth / additional headers | Not required for this synthetic Weather P1 case |

This is a standard Gateway3.15 MCP Proxy URL. Do not select an AI Gateway MCP entity as the Source.
The MCP runtime resolves this cluster DNS URL; it is not a URL to open directly in the Mac browser.
Actual field availability and registration errors are validation inputs. If the type is unavailable, return the displayed field names/error.

## 2: Add one mixed MCP Server

| Input | Value |
|---|---|
| MCP Server name | `agent-mcp-e2e-p1-mixed` |
| Sources | Existing API Source `property-insurance-product-api` plus the remote MCP Source above |
| Control plane | Existing `YOUR_CONTROL_PLANE_NAME` |
| Code Mode | Use the existing Code Mode configuration; do not search for a nonexistent toggle |

The existing Product Source uses the [pinned bundle spec](https://github.com/picketfence-labs/kong-api-bundle-insurance/blob/v0.1.3/services/product/openapi.yaml); do not edit it.
Preserve the existing World Weather and `kong-insurance` MCP Servers.

Return the **new MCP Server name or ID/displayed URL and state** in this Chat. If Source creation fails, return its name and error.
Codex then checks mixed Sources, read-only GET results, and the old MCP regression before G1 acceptance.
Registration alone does not complete P1; confirm an actual round trip. These checks make no demo LLM/Lakera calls.

## Established results and retained resources

- Proxy and direct paths returned the same one-city March aggregate: 10 records, mean11.09°C, without following redirects. Evidence (`docs/testing/evidence/e2e-p1-2026-12-02/weather-proxy-02.json`, local receipt)
- Actual generated-MCP admission injection, parent continuity to a separate Product API Pod, and OTLP delivery passed two runs. Evidence (`docs/testing/evidence/e2e-p1-2026-12-02/cluster-trace-02.json`, local receipt)
- Original and canary generated app.py hashes match; credential values and code bodies were not saved. Hashes (`docs/testing/evidence/e2e-p1-2026-12-02/generated-code-hashes.json`, local receipt)
- Retain the four dedicated Proxy CRs and added Operator while awaiting registration. Do not remove the Source URL without coordinating. See current canary results/cleanup receipts for SDK fixture retention.
- Real Tool names include Source prefixes. Discover them rather than hardcoding `getTemperatures`. P1 manually calls GET only; final Tool-write enforcement is later acceptance work.
