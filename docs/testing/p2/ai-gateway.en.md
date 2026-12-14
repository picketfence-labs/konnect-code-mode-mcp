# Prepare the dedicated AI Gateway control plane and data plane

> 日本語: [ai-gateway.md](ai-gateway.md)

Add a dedicated AI Gateway2.3.3 to the existing Minikube without changing shared Gateway configuration. On December4, explicit confirmation authorized the five dedicated resources. The Gateway, certificate, Secret, Deployment and Service were created. Pod Ready, Node2.3.3/Fully Compatible, expected internal404 and zero remaining plan changes were verified. Models and Agent traffic remain unconfigured. It includes no live LLM/Lakera traffic.

## Recorded results

The saved-plan hash and key/certificate match were verified before applying two Konnect and three Kubernetes creates. Shared Gateways and the namespace itself were unchanged. Rollout succeeded, minimum runtime is2.3, Node version2.3.3 is Fully Compatible, and the ClusterIP8000 has no external IP. An unconfigured Route returned404 from the existing UI Pod. Replanning the same inputs produced zero creates/updates/deletes. LLM/Lakera calls:0.

Saved-plan execution cannot combine `--require-namespace` with `--plan`. Enforce namespace during plan generation and verify scope/hash before execution. The first attempt stopped at argument validation; absence was read back before applying the same plan with supported syntax.

## Resources and ownership

Create one `agent-mcp-e2e-demo` AI Gateway and one public data-plane certificate through kongctl in that namespace. The repository owns `config/konnect/e2e-ai-gateway.yaml`. Create one `e2e-ai-gateway-mtls` TLS Secret and one Deployment/ClusterIP Service in the existing `agent-mcp-e2e-demo` Kubernetes namespace, using `deploy/ai-gateway/e2e-ai-gateway.yaml.template`.

The namespace also holds the OTel Operator: do not create or delete the namespace as part of this packet. Do not adopt, update or delete shared Gateway or Context Mesh resources. The verified Konnect plan has two CREATE operations and no UPDATE/DELETE.

## Connection contract

- Pin AI Gateway2.3.3 by multi-architecture index digest. The image publishes arm64/amd64 and its UID/GID is1001.
- Connect to the dedicated Gateway's HTTPS configuration/telemetry endpoints using mTLS. Do not pass the management PAT to the Pod.
- Register only the public certificate with Konnect. Supply the private key only through the dedicated Kubernetes TLS Secret. Keep generated files/plans outside Git in0700 directories with0600 files.
- Use an internal HTTP8000 ClusterIP. Add no LoadBalancer or host port. Disable the admin listener; do not expose status8100 through the Service.
- Start with an empty control plane and verify connection only. Models, Agents, Providers, guards and full telemetry remain later acceptance work.
- Do not start a paid contract or expand a spending allowance. Check existing contract scope and the new Gateway's hybrid/minimum-runtime fields; stop before Pod creation if they do not fit the pinned image.

## Generate a preview

Use existing Konnect administration authentication, Python3.14, OpenSSL and kongctl1.13.0. Create a private0700 directory outside Git. With umask077, generate a new RSA2048 certificate/key with CN`agent-mcp-e2e-demo` and365-day validity. Do not copy shared Gateway keys.

```bash
python3 scripts/e2e_p2_gateway_plan.py   --certificate /PRIVATE_DIRECTORY/tls.crt   --output-dir /private/tmp/NEW_PLAN_DIRECTORY
```

The helper rejects private keys, resources outside the dedicated Gateway/certificate packet, updates/deletes, other namespaces and another Gateway identity. It writes a derived public-certificate manifest and saved plan only in the private output directory. It does not mutate resources. Verify that the approved certificate fingerprint corresponds to the retained private key before applying.

```bash
python3 -m unittest discover -s tests/e2e/p2 -p 'test_*.py'
```

Ten tests cover scope, private-key and endpoint misrouting. The Kubernetes template passed server dry-run with placeholder hosts. This does not prove live control-plane connection or Pod startup.

## Apply after confirmation

After conversation confirmation of the plan and the certificate/Secret/Deployment/Service scope:

1. Recheck the saved-plan hash and its two-create scope, apply it, and read back the exact IDs/management namespace. Check remaining drift with the same inputs.
2. Privately retrieve metadata for the dedicated Gateway. Check hybrid and minimum-runtime fields.
3. Render only from its own endpoints. The renderer rejects another owner/Gateway, HTTP, credential-bearing URLs and unexpected domains.

```bash
python3 scripts/e2e_p2_gateway_render.py   --gateway-json /PRIVATE_DIRECTORY/gateway.json   --output /PRIVATE_DIRECTORY/deployment.yaml
```

4. Confirm the namespace and resource ownership, then create the dedicated TLS Secret. Never write the private key to stdout, Git or plan. Run server dry-run with the resolved endpoints before applying the same manifest.
5. Check rollout/readiness, Konnect Node version/connection and a404 for an unconfigured proxy Route. This does not call a model.

## Stop and removal boundaries

Separate Deployment stop, Pod/Service/Secret deletion, and Konnect Gateway/certificate removal. Do not delete the namespace or shared Gateways. Read back partial creation before recovery; do not retry creates blindly. Reassess removal scope after later configuration or traffic has been added.

See [Operator update](README.en.md), [architecture](../../ARCHITECTURE.en.md), [deployment contract](../../development/kubernetes-target.en.md), and [testing index](../README.en.md).

## Konnect CP and licensing

The CP runs in Konnect and both DPs run in the same Minikube. December5 metadata confirms Konnect mode/data_plane/Ready and no explicit static license env/file mounts on both DPs. Use automatic Konnect licensing without adding a KongLicense/static key. See [official licensing](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license). KongAI model keys use a [separate Config Store/Vault configuration](../p4/kongai-auth-preview.en.md).
