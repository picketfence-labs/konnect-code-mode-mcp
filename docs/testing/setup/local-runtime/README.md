# Minikube デプロイ手順

> English: [README.en.md](README.en.md)

> 全体の構築順・設定契約・停止/再開は[運用ガイド](../../OPERATIONS.md)を先に参照してください。このページを既存Weather/UIのデプロイcommandの正本とします。

本ファイルは mock-api のデプロイ手順。Kong Operator インストール + Konnect
Control Plane/DataPlane 接続手順は [deploy/kong-operator/README.md](../kong-operator/README.md)、
Chat UI のデプロイ手順は [deploy/chat-ui/](../../../../deploy/chat-ui/)、ログ基盤（Grafana Loki + Promtail）の
デプロイ手順は [deploy/observability/README.md](../observability/README.md) を参照。

mock-api（世界都市気温 API）を Minikube にデプロイする手順。
Service は `ClusterIP`。クラスタ内（Kong DP など）は Service DNS で参照し、
**mock-api 単体の直接ヘルスチェックは `kubectl port-forward`**（固定ポート `8088`）で行う。
デモ本番のクエリ経路（Kong DP 経由）は、後述の **`minikube tunnel`**（2026-09-04 実機検証済み）で
Mac から到達させる方針にした（`deploy/kong/mock-api-kong.yaml` の `KongRoute /mock-api` 参照）。

## ポート割当（固定）

| サービス | クラスタ内 | Mac ローカル |
|---|---|---|
| mock-api（直接） | Service `demo/mock-api` :80（→ Pod :8000） / DNS `mock-api.demo.svc.cluster.local` | port-forward: **`localhost:8088`** ← 固定。mock-api単体の疎通確認用 |
| Kong DP（proxy） | Service `dataplane-ingress-dataplane-*`（LoadBalancer、Kong Operator管理） | `minikube tunnel` 経由の LoadBalancer external-ip:80 → `http://localhost/mock-api`（KongRoute `strip_path: true`。**検証済み**） |
| chat-ui | Service `demo/chat-ui` :80（→ Pod :3000） | `minikube tunnel` 経由 → `http://localhost/chat-ui`（KongRoute `strip_path: false` + Next.js `basePath`。**検証済み、2026-09-05**。port-forward不要） |

## 前提

- Minikube 稼働中（driver=docker、macOS）
- `kubectl` がクラスタに接続済み

## 構成図

[![mock-api on Minikube: ネットワーク到達性](../../../assets/diagrams/deploy-network-topology.png)](https://picketfence-labs.github.io/diagrams/6161fd80ff08/)

*（画像クリックでインタラクティブ版を開く）*

> **macOS + docker driver の制約**: ノードが Docker Desktop の VM 内で動くため、
> クラスタ内ネットワークは Mac ホストから直接ルーティングできない。**Mac から手元で
> 叩く時は `kubectl port-forward`**（mock-api は固定 `8088`）を使う。クラスタ内
> （Kong DP → mock-api）は Service DNS `mock-api.demo.svc.cluster.local` で到達可能。

## 手順

### 1. mock-api イメージを minikube 内にビルド（外部レジストリ不要）

```bash
eval $(minikube docker-env)
docker build -t mock-api:0.1.0 mock-api/
eval $(minikube docker-env -u)   # 元の docker に戻す
```

### 2. デプロイ

```bash
kubectl apply -f deploy/mock-api/mock-api.yaml
kubectl -n demo rollout status deploy/mock-api
kubectl -n demo get svc mock-api
```

### 3. Mac から到達可能にする（別ターミナルで常駐）

```bash
kubectl -n demo port-forward svc/mock-api 8088:80
```

### 4. 疎通確認（Mac から、mock-api 単体）

```bash
curl http://localhost:8088/health
curl http://localhost:8088/cities | head -c 300
curl "http://localhost:8088/temperatures?city_id=1&month=3"
```

### 5. Kong DP をMacから到達可能にする（`minikube tunnel`）

デモ本番のクエリは mock-api に直接ではなく Kong DP → `KongRoute` 経由で通す想定。
`minikube tunnel` は LoadBalancer Service に到達可能な external-ip を割り当てる
minikube 標準機能で、MetalLB（撤去済み）とは別の仕組み。

```bash
# mock-api を Kong 経由で公開する KongService/KongRoute を適用
kubectl apply -f deploy/kong/mock-api-kong.yaml

# 別ターミナルで常駐（sudo パスワードを要求される。80/443 の特権ポートバインドのため。
# Ctrl-C で停止）
minikube tunnel

# Kong DP の LoadBalancer external-ip を確認
kubectl get svc -n default -l app=dataplane,gateway-operator.konghq.com/dataplane-service-type=ingress -o wide
```

⚠️ `minikube tunnel` は対話的な `sudo` パスワード入力を要求するため、非対話シェル
（エージェントのバックグラウンド実行等）からは起動を完了できない。**利用者本人が
ターミナルで直接実行する**こと。

疎通確認（Mac から。パスは `KongRoute` の `paths: /mock-api` + `strip_path: true`）:

```bash
curl http://localhost/mock-api/health
```

**検証済み（2026-09-04）**: docker driver 環境でも `minikube tunnel` 経由で
LoadBalancer external-ip（`127.0.0.1`）が Mac から到達可能であることを確認
（MetalLB は同環境で到達不可だったが、`minikube tunnel` は制約を受けない）。

## 動作確認済みの状態

- `kubectl -n demo get pods` → `mock-api-*` が Running
- Mac から: `kubectl -n demo port-forward svc/mock-api 8088:80` 経由で到達可能
  （`{"status":"ok","cities":100,"temperatures":12000}`）
- クラスタ内から: `http://mock-api.demo.svc.cluster.local/health` で到達可能
  （Kong DP が使う経路。OpenAPI spec `servers[0]` に設定済み）
- Kong DP 経由（`minikube tunnel` + `KongRoute /mock-api`）: **検証済み（2026-09-04）**。
  `curl http://localhost/mock-api/health` → `200 OK`（`X-Kong-Upstream-Latency` ヘッダーで
  Kong 経由であることも確認）。`/cities`・`/temperatures?city_id=1&month=3` も到達可能

## 片付け

```bash
kubectl delete -f deploy/mock-api/mock-api.yaml
# port-forward は Ctrl-C で停止
```

## Chat UI（Next.js + Vercel AI SDK + MCP client）

デモ本体のAIエージェント役をブラウザから使えるようにするChat UI。MCPサーバー
（Kong DP経由）へは**クラスタ内から内部Service DNSで直接到達**するため
（`minikube tunnel`は不要）。Chat UI自体はmock-apiと同様、
`KongService`/`KongRoute`（`deploy/kong/chat-ui-kong.yaml`）でKong DP経由に公開しており、
`minikube tunnel`さえ動いていればMac側のport-forwardは不要（`http://localhost/chat-ui`）。
技術スタックの背景は[ADR-0004](../../../development/decisions/0004-chat-ui-tech-stack.md)参照。

**Next.js `basePath: '/chat-ui'` について**: Chat UI（Next.js）は`/`ではなく
`/_next/*`（静的アセット）や`/api/chat`（APIルート）など複数パスを持つため、
mock-apiのような`strip_path: true`のパスプレフィックス変換とは相性が悪い
（変換すると`/chat-ui/_next/...`のようなアプリ内部の絶対パスがKongに届かず404になる）。
そこで`chat-ui/next.config.js`に`basePath: '/chat-ui'`を設定し、
Next.jsアプリ自身がこのプレフィックス込みでルーティングする方式にした
（`KongRoute`側は`strip_path: false`）。この値はビルド時にクライアントバンドルへ
埋め込まれるため、変更する場合はイメージの再ビルドが必要（`chat-ui/app/page.tsx`の
`useChat`に渡す`DefaultChatTransport`の`api`パスも合わせて変更すること）。

### Mac で Weather と Insurance を起動する

両方の MCP ルートをデプロイし、`minikube tunnel` を起動する。`chat-ui/` で `(umask 077; cp -n .env.example .env.local)` を実行する。既にファイルがある場合は、[設定例](../../../../chat-ui/.env.example)の2つの MCP URL、プロバイダー、モデルを既存ファイルに反映する。

`OPENAI_COMPATIBLE_BASE_URL` にゲートウェイのベース URL を設定する。ヘッダー認証では、管理者が指定するヘッダー名・ルーティング値を `OPENAI_COMPATIBLE_HEADERS_JSON` に設定し、Bearer トークン欄は空にする。Bearer 認証では `OPENAI_COMPATIBLE_API_KEY` を設定する。Node.js 22 で `npm ci` と `npm run dev` を実行し、`http://localhost:3000/chat-ui` を開く。[World Weather](../../scenarios/TEST_WORLD_WEATHER.md) と [Insurance I-1](../../scenarios/TEST_INSURANCE.md) の質問で両方の接続を確認する。

### 1. Kong DP の内部Service名を確認し、MCP_WEATHER_URLとMCP_INSURANCE_URLを埋める

```bash
kubectl get svc -n default -l app=dataplane,gateway-operator.konghq.com/dataplane-service-type=ingress -o wide
```

上記で得られたService名（例: `dataplane-ingress-dataplane-9zrnp`）を使い、
`deploy/chat-ui/chat-ui.yaml`の`MCP_WEATHER_URL`と`MCP_INSURANCE_URL`を、
同じService名を使ってそれぞれ次の形式に書き換える:

```
MCP_WEATHER_URL=http://<service名>.default.svc.cluster.local/mcp/world-monthly-temperature
MCP_INSURANCE_URL=http://<service名>.default.svc.cluster.local/mcp/kong-insurance
```

### 2. Chat UI イメージを minikube 内にビルド

```bash
eval $(minikube docker-env)
docker build -f chat-ui/Dockerfile -t chat-ui:0.4.0 .
eval $(minikube docker-env -u)
```

`imagePullPolicy: IfNotPresent`のため、同じタグで再ビルドしても、既に動いているPodは古いイメージのまま起動し直すことがある。Chat UIを変更したら、`chat-ui/package.json`の`version`と`deploy/chat-ui/chat-ui.yaml`の`image`のタグを上げてからビルドする（0.2.0で2つのMCP Serverへの同時接続に対応）。

### 3. モデルの接続設定を Secret に登録

Google Gemini を使う場合は、アクセス制限付きの env ファイルに `GEMINI_API_KEY` を設定し、`chat-ui-secrets` を作成する。`LLM_PROVIDER` の既定は `google`。

```bash
kubectl -n demo create secret generic chat-ui-secrets \
  --from-env-file=/path/to/google-chat-ui.env --dry-run=client -o yaml |
  kubectl -n demo apply -f -
```

OpenAI 互換の Chat Completions API を使う場合は、別の env ファイルに次の設定を保存し、`chat-ui-openai-compatible-secrets` を作成する。認証情報はサーバーの起動時に Secret から渡す。

```dotenv
LLM_PROVIDER=openai-compatible
OPENAI_COMPATIBLE_BASE_URL=https://api.example.com/v1
OPENAI_COMPATIBLE_MODEL=YOUR_LOGICAL_MODEL
OPENAI_COMPATIBLE_API_KEY=YOUR_BEARER_TOKEN
OPENAI_COMPATIBLE_INCLUDE_USAGE=true
```

上の URL には SDK が `/chat/completions` を付ける。API が独自ヘッダーを求める場合は `OPENAI_COMPATIBLE_HEADERS_JSON` にヘッダー名と文字列値の JSON オブジェクトを設定する。`stream_options.include_usage` を受け付けない API では `OPENAI_COMPATIBLE_INCLUDE_USAGE` を省略する。

```bash
kubectl -n demo create secret generic chat-ui-openai-compatible-secrets \
  --from-env-file=/path/to/openai-compatible-chat-ui.env --dry-run=client -o yaml |
  kubectl -n demo apply -f -
```

Secret 用にはプロバイダー設定だけを含む、アクセスを制限したファイルを用意する。`kubectl --from-env-file` はシェル変数や外側の引用符をそのまま読み取るため、ヘッダー JSON は展開済みの値を1行で記入する。既存 Secret の更新にも同じコマンドを使う。

### 4. デプロイ

```bash
kubectl apply -f deploy/chat-ui/chat-ui.yaml
kubectl -n demo rollout status deploy/chat-ui
```

稼働中の Deployment の Secret を更新した場合は、Pod を再起動して新しい環境変数を読み込ませる。再起動後のPodで設定したプロバイダーと論理Modelを確認します。

```bash
kubectl -n demo rollout restart deployment/chat-ui
kubectl -n demo rollout status deployment/chat-ui --timeout=120s
kubectl -n demo exec deployment/chat-ui -- printenv LLM_PROVIDER OPENAI_COMPATIBLE_MODEL
```

設定したプロバイダーと論理Modelが順に表示されます。`YOUR_LOGICAL_MODEL` は管理者から受け取った名前へ置き換えます。

### 5. Kong DP経由でMacから到達可能にする

mock-apiと同じ`minikube tunnel`（前提: 別ターミナルで常駐済み。§5「Kong DP を Mac から
到達可能にする」参照）を使う。追加で必要なのはKong route定義の適用のみ:

```bash
kubectl apply -f deploy/kong/chat-ui-kong.yaml
```

ブラウザで `http://localhost/chat-ui` を開き、「過去10年の3月の平均気温Top5を教えてください」
等を送信して動作確認する（**検証済み、2026-09-05**）。

### 片付け

```bash
kubectl delete -f deploy/chat-ui/chat-ui.yaml
kubectl delete -f deploy/kong/chat-ui-kong.yaml
kubectl -n demo delete secret chat-ui-secrets chat-ui-openai-compatible-secrets --ignore-not-found
```
