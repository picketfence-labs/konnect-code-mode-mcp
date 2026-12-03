# Live validation 2026-12-03

> 日本語: [README.md](README.md)

Deployed eight dedicated canary resources to Minikube and confirmed three Ready Pods, SDK injection, and actual parents from generated MCP to Product API to OTLP in two runs. Generated-code hashes matched. The eight test resources were owner-checked and removed afterward.

The [public summary](summary.json) excludes environment IDs, secrets, and raw payloads. Provider/Lakera calls were zero. This does not prove the complete A2A/LLM/Tempo flow.

Return to the [testing index](../../README.en.md).

## Real registration and mixed-source round trip

Created a remote Weather source and dedicated mixed interface on the existing Context Mesh CP. The Operator deployed a third generated MCP server. Product health and ten March Weather records with mean 11.09°C succeeded through the standard MCP Proxy. No live LLM call was made.

Moved the two existing Conversion Listeners to this repository management namespace while preserving URLs, tools, and ACLs, with zero post-diff. Agent registration and a running Guide application remain separate states.

The [repo probe](../../p1/README.en.md#recheck-the-read-only-mixed-source-round-trip) reproduced the same result. The mixed server was created through the bounded API bootstrap, distinct from the normal administrator UI procedure. Management namespace transfer does not retire the old Conversion URLs or move their hosting Gateway.
