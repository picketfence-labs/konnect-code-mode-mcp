# Minikube Deployment Steps

> Japanese (authoritative): [README.md](README.md) — this English version is a translation.

> For the complete setup order, configuration contract, and stop/resume behavior, start with [Operations](../../OPERATIONS.en.md). This page owns the existing Weather/UI deployment commands.

This file describes how to deploy mock-api. For Kong Operator installation and Konnect Control Plane/DataPlane connection, see [deploy/kong-operator/README.md](../kong-operator/README.en.md). For Chat UI deployment, see [deploy/chat-ui/](../../../../deploy/chat-ui/); for the logging stack (Grafana Loki + Promtail), see [deploy/observability/README.md](../observability/README.en.md).

Steps to deploy mock-api (world city temperature API) to Minikube. The Service is `ClusterIP`. In-cluster callers (such as Kong DP) use Service DNS; **direct health checks of mock-api** use `kubectl port-forward` (fixed port `8088`). The production demo query path (through Kong DP) is reachable from Mac using **`minikube tunnel`** (verified on 2026-09-04; see `KongRoute /mock-api` in `deploy/kong/mock-api-kong.yaml`).

## Port assignments (fixed)

| Service | In cluster | Mac local |
|---|---|---|
| mock-api (direct) | Service `demo/mock-api` :80 (→ Pod :8000) / DNS `mock-api.demo.svc.cluster.local` | port-forward: **`localhost:8088`** ← fixed; for mock-api connectivity checks only |
| Kong DP (proxy) | Service `dataplane-ingress-dataplane-*` (LoadBalancer, managed by Kong Operator) | LoadBalancer external-ip:80 through `minikube tunnel` → `http://localhost/mock-api` (`KongRoute strip_path: true`; **verified**) |
| chat-ui | Service `demo/chat-ui` :80 (→ Pod :3000) | Through `minikube tunnel` → `http://localhost/chat-ui` (`KongRoute strip_path: false` + Next.js `basePath`; **verified 2026-09-05**; no port-forward needed) |

## Prerequisites

- Minikube is running (driver=docker, macOS).
- `kubectl` is connected to the cluster.

## Architecture diagram

[![mock-api on Minikube: network reachability](../../../assets/diagrams/deploy-network-topology.png)](https://picketfence-labs.github.io/diagrams/6161fd80ff08/)

*(Click the image to open the interactive version.)*

> **macOS + docker driver limitation**: Nodes run inside a Docker Desktop VM, so the cluster network cannot be routed directly from the Mac host. **Use `kubectl port-forward` when making local calls from Mac** (mock-api uses fixed port `8088`). Inside the cluster (Kong DP → mock-api), the Service is reachable through DNS `mock-api.demo.svc.cluster.local`.

## Steps

### 1. Build the mock-api image inside Minikube (no external registry needed)

```bash
eval $(minikube docker-env)
docker build -t mock-api:0.1.0 mock-api/
eval $(minikube docker-env -u)   # 元の docker に戻す
```

### 2. Deploy

```bash
kubectl apply -f deploy/mock-api/mock-api.yaml
kubectl -n demo rollout status deploy/mock-api
kubectl -n demo get svc mock-api
```

### 3. Make it reachable from Mac (keep running in a separate terminal)

```bash
kubectl -n demo port-forward svc/mock-api 8088:80
```

### 4. Verify connectivity from Mac (mock-api directly)

```bash
curl http://localhost:8088/health
curl http://localhost:8088/cities | head -c 300
curl "http://localhost:8088/temperatures?city_id=1&month=3"
```

### 5. Make Kong DP reachable from Mac (`minikube tunnel`)

The production demo query is expected to go through Kong DP → `KongRoute`, not directly to mock-api. `minikube tunnel` is a standard Minikube feature that assigns an external IP reachable for LoadBalancer Services. It is separate from MetalLB (removed).

```bash
# mock-api を Kong 経由で公開する KongService/KongRoute を適用
kubectl apply -f deploy/kong/mock-api-kong.yaml

# 別ターミナルで常駐（sudo パスワードを要求される。80/443 の特権ポートバインドのため。
# Ctrl-C で停止）
minikube tunnel

# Kong DP の LoadBalancer external-ip を確認
kubectl get svc -n default -l app=dataplane,gateway-operator.konghq.com/dataplane-service-type=ingress -o wide
```

`minikube tunnel` requires interactive `sudo` password input, so it cannot be started from a non-interactive shell (such as an agent's background process). **The user must run it directly in a terminal.**

Verify connectivity from Mac (path uses `KongRoute` `paths: /mock-api` + `strip_path: true`):

```bash
curl http://localhost/mock-api/health
```

**Verified (2026-09-04)**: Even with docker driver, the LoadBalancer external IP (`127.0.0.1`) is reachable from Mac through `minikube tunnel` (MetalLB was unreachable in the same environment, but `minikube tunnel` is not affected by that limitation).

## Verified operating state

- `kubectl -n demo get pods` → `mock-api-*` is Running.
- From Mac: reachable through `kubectl -n demo port-forward svc/mock-api 8088:80` (`{"status":"ok","cities":100,"temperatures":12000}`).
- In the cluster: reachable at `http://mock-api.demo.svc.cluster.local/health` (path used by Kong DP; configured in OpenAPI spec `servers[0]`).
- Through Kong DP (`minikube tunnel` + `KongRoute /mock-api`): **verified (2026-09-04)**. `curl http://localhost/mock-api/health` → `200 OK` (also confirmed Kong path from the `X-Kong-Upstream-Latency` header). `/cities` and `/temperatures?city_id=1&month=3` are reachable too.

## Cleanup

```bash
kubectl delete -f deploy/mock-api/mock-api.yaml
# port-forward は Ctrl-C で停止
```

## Chat UI (Next.js + Vercel AI SDK + MCP client)

The Chat UI lets you use the demo's AI agent role in a browser. It **connects directly to the MCP Server through the internal Service DNS from inside the cluster** (through Kong DP; `minikube tunnel` is not needed for that connection). Like mock-api, the Chat UI itself is exposed through Kong DP using `KongService` / `KongRoute` (`deploy/kong/chat-ui-kong.yaml`), so no Mac-side port-forward is needed as long as `minikube tunnel` is running (`http://localhost/chat-ui`). See [ADR-0004](../../../development/decisions/0004-chat-ui-tech-stack.md) for technology background.

**About Next.js `basePath: '/chat-ui'`**: Chat UI (Next.js) uses multiple paths such as `/_next/*` (static assets) and `/api/chat` (API route), not just `/`. Therefore, it does not work well with a path-prefix rewrite using `strip_path: true` like mock-api (the rewrite prevents absolute application paths such as `/chat-ui/_next/...` from reaching Kong, resulting in 404s). Instead, set `basePath: '/chat-ui'` in `chat-ui/next.config.js` so the Next.js app routes with the prefix included (`KongRoute` uses `strip_path: false`). This value is embedded in the client bundle at build time, so changes require rebuilding the image. Also update the `api` path passed to `DefaultChatTransport` in `useChat` in `chat-ui/app/page.tsx`.

### Run Weather and Insurance from your Mac

Start `minikube tunnel` with both MCP routes deployed. From `chat-ui/`, run `(umask 077; cp -n .env.example .env.local)`. If the file already exists, update it with the two MCP URLs, provider and model from the [example](../../../../chat-ui/.env.example).

Set `OPENAI_COMPATIBLE_BASE_URL` to your gateway base URL. For header-based authentication, set `OPENAI_COMPATIBLE_HEADERS_JSON` using the header names and routing values from your gateway administrator and leave the Bearer token field empty. For Bearer authentication, set `OPENAI_COMPATIBLE_API_KEY`. With Node.js 22 installed, run `npm ci` and `npm run dev`, then open `http://localhost:3000/chat-ui`. Check [World Weather](../../scenarios/TEST_WORLD_WEATHER.en.md) and [Insurance I-1](../../scenarios/TEST_INSURANCE.en.md) to exercise both MCP routes.

### 1. Find the internal Kong DP Service name and set MCP_WEATHER_URL and MCP_INSURANCE_URL

```bash
kubectl get svc -n default -l app=dataplane,gateway-operator.konghq.com/dataplane-service-type=ingress -o wide
```

Use the Service name returned above (for example, `dataplane-ingress-dataplane-9zrnp`) and update `MCP_WEATHER_URL` and `MCP_INSURANCE_URL` in `deploy/chat-ui/chat-ui.yaml` to the following formats, using that same Service name:

```
MCP_WEATHER_URL=http://<service名>.default.svc.cluster.local/mcp/world-monthly-temperature
MCP_INSURANCE_URL=http://<service名>.default.svc.cluster.local/mcp/kong-insurance
```

### 2. Build the Chat UI image inside Minikube

```bash
eval $(minikube docker-env)
docker build -f chat-ui/Dockerfile -t chat-ui:0.4.0 .
eval $(minikube docker-env -u)
```

Because of `imagePullPolicy: IfNotPresent`, rebuilding with the same tag can leave Pods starting from the old image. When you change the Chat UI, bump the tag in `version` of `chat-ui/package.json` and `image` of `deploy/chat-ui/chat-ui.yaml` before building (0.2.0 added simultaneous connection to the two MCP Servers).

### 3. Register model connection settings as a Secret

For Google Gemini, set `GEMINI_API_KEY` in an access-restricted env file and create `chat-ui-secrets`. The default for `LLM_PROVIDER` is `google`.

```bash
kubectl -n demo create secret generic chat-ui-secrets \
  --from-env-file=/path/to/google-chat-ui.env --dry-run=client -o yaml |
  kubectl -n demo apply -f -
```

For an OpenAI-compatible Chat Completions API, save the settings below in a separate env file and create `chat-ui-openai-compatible-secrets`. The server reads credentials from this Secret at startup.

```dotenv
LLM_PROVIDER=openai-compatible
OPENAI_COMPATIBLE_BASE_URL=https://api.example.com/v1
OPENAI_COMPATIBLE_MODEL=YOUR_LOGICAL_MODEL
OPENAI_COMPATIBLE_API_KEY=YOUR_BEARER_TOKEN
OPENAI_COMPATIBLE_INCLUDE_USAGE=true
```

The SDK appends `/chat/completions` to the base URL. Set `OPENAI_COMPATIBLE_HEADERS_JSON` to a JSON object with string values if your API requires custom headers. Omit `OPENAI_COMPATIBLE_INCLUDE_USAGE` if your API does not accept `stream_options.include_usage`.

```bash
kubectl -n demo create secret generic chat-ui-openai-compatible-secrets \
  --from-env-file=/path/to/openai-compatible-chat-ui.env --dry-run=client -o yaml |
  kubectl -n demo apply -f -
```

Use a separate, access-restricted file containing only the provider settings. In a `kubectl --from-env-file` input, supply the actual header JSON on one line. Shell variable references and surrounding shell quotes are read literally. Run the same command to update an existing Secret.

### 4. Deploy

```bash
kubectl apply -f deploy/chat-ui/chat-ui.yaml
kubectl -n demo rollout status deploy/chat-ui
```

After updating a Secret on an existing deployment, restart the Pods so their environment picks up the new settings. Confirm the configured provider and logical Model in the replacement Pod.

```bash
kubectl -n demo rollout restart deployment/chat-ui
kubectl -n demo rollout status deployment/chat-ui --timeout=120s
kubectl -n demo exec deployment/chat-ui -- printenv LLM_PROVIDER OPENAI_COMPATIBLE_MODEL
```

The configured provider and logical Model appear on separate lines. Replace `YOUR_LOGICAL_MODEL` with the name supplied by your environment owner.

### 5. Make it reachable from Mac through Kong DP

Use the same `minikube tunnel` as mock-api (prerequisite: already running in another terminal; see §5 “Make Kong DP reachable from Mac”). The only additional step is applying the Kong route definition:

```bash
kubectl apply -f deploy/kong/chat-ui-kong.yaml
```

Open `http://localhost/chat-ui` in a browser and submit a query such as “過去10年の3月の平均気温Top5を教えてください” to verify it ( **verified 2026-09-05**).

### Cleanup

```bash
kubectl delete -f deploy/chat-ui/chat-ui.yaml
kubectl delete -f deploy/kong/chat-ui-kong.yaml
kubectl -n demo delete secret chat-ui-secrets chat-ui-openai-compatible-secrets --ignore-not-found
```
