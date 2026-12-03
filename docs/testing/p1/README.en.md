# Engineering entry for the Agent MCP End-to-End extension

> 日本語: [README.md](README.md)

This page is for development and validation. Demo readers should start at [README](../../../README.en.md), [Architecture](../../ARCHITECTURE.en.md), and [Demo](../../DEMO.en.md). [Status](../STATUS.en.md) is the current version/availability summary.

Use the [current role mapping](../../ARCHITECTURE.en.md#roles-and-konnect-registration-names): Chat UI handles conversation/delegation, while Insurance Guide and Weather Guide are domain-specific targets. UI changes and additional Agents are allowed; acceptance depends on UX, protocols, observability, and a working demo.

The [Kubernetes deployment contract](../../development/kubernetes-target.en.md) fixes the P2/P4 target: standard Gateway3.15, AI Gateway2.3.3, and both Guides in the same Minikube cluster, with ghcr for custom Guide images. P1 success does not prove production-path deployment.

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
2. Review boundaries in [Architecture](../../ARCHITECTURE.en.md) and [ADR0009](../../development/decisions/0009-agent-mcp-e2e-canary-architecture.md).
3. Read the history and limits in [P1 results](p1-results.en.md).
4. Replace placeholders in the [registration template](konnect-source-registration.en.md) for your environment; an administrator performs the UI work.
5. Follow [Testing](../README.en.md), rerun only the selected scope, and record evidence plus cleanup.

Keep environment receipts, credentials, and concrete management IDs out of the public repo. A successful bounded probe is not acceptance of the permanent deployment, real SaaS, or the entire E2E path. Confirm scope, owner, and cleanup before new Provider calls, shared updates, or removal.

## Recheck the read-only mixed-source round trip

The dedicated P1 server is registered. The normal registration procedure uses the administrator UI, but the 12/3 validation created this slice through the bounded API bootstrap script. This result does not authorize automatic changes to other shared Sources.

With the existing Minikube and localhost entry available, run from the repo root. In another environment, replace `MCP_URL` with your local mixed MCP endpoint.

```bash
MCP_URL=http://localhost/mcp/agent-mcp-e2e-p1-mixed node tests/e2e/p1/mixed_source_probe.mjs
```

The probe discovers source-prefixed names, then runs only a Product health GET and one city's March Weather aggregate. It compares the result with the independently computed fixture expectation of ten records and mean 11.09°C. Success returns `pass: true` and exit code 0. It makes no LLM/Lakera calls, write API calls, or resource creation/deletion calls. The assurance covers Product health and one city, not all six Insurance APIs or A2A/Tempo.

This repo now owns the management namespace of both Conversion Listeners; the shared AI Gateway still hosts them. Moving callers to the new Context Mesh endpoint and retiring the old URLs are separate operations. See the [live validation](../evidence/live-2026-12-03/README.en.md) for current state.
