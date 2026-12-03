# Engineering entry for the Agent MCP End-to-End extension

> 日本語: [README.md](README.md)

This page is for development and validation. Demo readers should start at [README](../../README.en.md), [Architecture](../ARCHITECTURE.en.md), and [Demo](../DEMO.en.md). [Status](../STATUS.en.md) is the current version/availability summary.

## Extension contract

Delegate from the UI Agent to a separate Agent over A2A and use API plus remote MCP sources through Context Mesh. Scope includes the standard Gateway Weather Proxy, AI Gateway2.3.3 directional guards, KongAI models, Loki/Tempo/Alloy, and kongctl model switching with fixed Agents. Preserve existing Weather/Insurance behavior and other writers’ diffs.

## Three feasibility questions

| Question | Required evidence | Reference |
|---|---|---|
| Proxy source | Direct/Proxy schema and result equality, real Source registration | [Registration template](konnect-source-registration.en.md) |
| Guard order | Sanitizer first in both directions, rejection/failure behavior, buffered scope | [P1 results](p1-results.en.md) |
| Trace | MCP _meta and actual HTTP parents, unchanged generated code, SDK admission | [P1 results](p1-results.en.md) |

## Reading order and evidence

1. Check [Status](../STATUS.en.md) for adopted, tested, and untested scope.
2. Review boundaries in [Architecture](../ARCHITECTURE.en.md) and [ADR0009](../decisions/0009-agent-mcp-e2e-canary-architecture.md).
3. Read the history and limits in [P1 results](p1-results.en.md).
4. Replace placeholders in the [registration template](konnect-source-registration.en.md) for your environment; an administrator performs the UI work.
5. Follow [Testing](../TESTING.en.md), rerun only the selected scope, and record evidence plus cleanup.

Keep environment receipts, credentials, and concrete management IDs out of the public repo. A successful bounded probe is not acceptance of the permanent deployment, real SaaS, or the entire E2E path. Confirm scope, owner, and cleanup before new Provider calls, shared updates, or removal.

