# konnect-code-mode-mcp

> English: [README.en.md](README.en.md)

Kong Konnect Context MeshとCode Modeを使い、AI AgentがAPIの大量データをサーバー側で集計し、必要な結果だけを受け取るローカルデモです。World WeatherとInsuranceの2つのユースケースを、ブラウザのChat UIから試します。

現在は、この既存デモへA2A委譲・LLM保護・全hop観測・モデル切替を追加するAgent MCP End-to-End構成を開発しています。既存の直接MCP経路と、採用済みだが実装途中のE2E構成を分けて説明します。

## 最初に確認すること

| 目的 | 読む文書 |
|---|---|
| 全体像と実行場所を把握する | [構成説明](docs/ARCHITECTURE.md) |
| 今できること・未実装・対象版を確認する | [実装状況](docs/testing/STATUS.md) |
| デモの説明順と質問例を見る | [実演台本](docs/DEMO.md) |
| 構築・設定・停止・再開する | [運用ガイド](docs/testing/OPERATIONS.md) |
| 動作と証拠を確かめる | [検証ガイド](docs/testing/README.md)・[検証手順](docs/testing/INSTRUCTIONS.md) |

## 承認済みの全体構成

[![承認済み2DP構成。DP1はContext MeshとMCP、DP2はA2AとLLMを担当。同じMinikubeへ配置する設計で、本配備は未完了。](docs/assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

画像をクリックするとArchifyのインタラクティブ図を開きます。日本語の図に対し、Viewerの固定操作UIは英語です。

このデモは、2026-12-03に承認された**同じKubernetesクラスタ内の2つのdata plane（2DP）**で進めます。

| data plane | 製品・担当 | 配置 |
|---|---|---|
| DP1 | Kong Gateway 3.15。Context Mesh生成MCPの入口、Weather MCP Proxy、既存UI/APIのHTTP入口 | Minikubeの既存`default`、Kong Operator管理 |
| DP2 | AI Gateway 2.3.3。GuideへのA2A転送、LLM保護、モデル切替、費用帰属 | 同じMinikubeの専用`agent-mcp-e2e-demo` |

Chat UIのサーバー側が対話を担当し、DP2経由でInsurance Guide／Weather GuideへA2A委譲します。両GuideはDP1経由でContext MeshのAPI/MCP Toolを使い、DP2経由でKongAIのLLMを使います。両Guideは別Deployment/Service、自作imageはghcrの検証済みdigestで固定します。KongAI・Lakera・管理SaaSのKonnectはクラスタ外です。

**構成の承認と全体の完成は別です。** 12/4に専用DP2とAlloy/Tempoの基盤を配備しました。実生成MCP/APIの限定traceは保存・参照済みです。2つのGuideはprotocol canaryを起動し、A2A両版の直接通信に加え、12/5に専用GatewayへのAgent2件の登録とGateway越し10件の通信を確認しました。[P4の現在地](docs/testing/p4/README.md)。UIとGuideのモデル/MCP runtime sourceは固定fixtureで検証済みです。[Guide runtime契約](docs/testing/p4/model-runtime.md)。実Provider・業務API・Gateway exporter・全hopの本結合は未完了です。既存Chat UIの直接MCP経路と共有Docker Gatewayは、[移行前の実配置](docs/ARCHITECTURE.md#現在の実配置)と[実装状況](docs/testing/STATUS.md)で確認できます。[2DPの理由・通信経路・管理責任](docs/ARCHITECTURE.md#2つのgatewayとkubernetesの配置)と[決定記録](docs/development/decisions/0010-two-dataplanes-kubernetes.md)も参照してください。

## 実登録名と役割

Konnectの `local-ai-gateway` には、A2A型の **Insurance Guide (demo)** と **Weather Guide (demo)** が登録されています。二つとも業務別Guideの登録で、UIの対話/orchestrator役とは別です。旧資料の「対話Agent A」はChat UI側の対話・委譲処理、「業務Agent B」はInsurance GuideとWeather Guideの2つの委譲先をまとめた表現でした。本資料では実名で示します。必要なUI改変・Agent追加は許容し、全体構成とUX・通信方式・観測・デモ成立を受入基準にします。

同じGatewayの **Insurance MCP** と **World Weather MCP** はともに `conversion-listener` です。HTTP APIをMCP Toolへ変換する経路で、MinikubeのContext Mesh生成MCP（4 meta-tool）とは別です。Guideの転送先アプリは今回の確認時点では未起動です。MCP/API定義はこのrepoへ管理移管し、収容先の共有Gatewayと登録typeは維持しています。詳細は[構成](docs/ARCHITECTURE.md)と[実地確認](docs/testing/evidence/live-2026-12-03/README.md)を参照してください。

## 現在の環境とアクセス先

以下は2026-12-03の照合と12/4の専用DP・観測追加を反映したローカルデモの入口です。別環境ではhost、namespace、Service名を自分の環境に置き換えます。

| 環境・機能 | 入口/endpoint | 認証・状態 |
|---|---|---|
| Konnect Console | [cloud.konghq.com](https://cloud.konghq.com/)、US / `hashi-sandbox` | 組織のSSO/ユーザーログイン。Context Mesh CPは `context-mesh-demo`、共有AI Gatewayは `local-ai-gateway` |
| Konnect管理API | `https://us.api.konghq.com` | 管理用PAT。実行用Consumer keyとは別 |
| Chat UI | [localhost/chat-ui](http://localhost/chat-ui) | ローカル用。UIサーバーがモデル/MCP認証を保持 |
| Mac開発UI | `http://localhost:3000/chat-ui` | `npm run dev` 時のみ |
| Grafana | [localhost/grafana](http://localhost/grafana)、health `/grafana/api/health` | 既存ローカル構成は匿名Admin。外部共有用の設定ではない |
| Context Mesh Weather MCP | `http://localhost/mcp/world-monthly-temperature` | 既存ローカルMCP入口、4 meta-tool |
| Context Mesh Insurance MCP | `http://localhost/mcp/kong-insurance` | 既存ローカルMCP入口、4 meta-tool |
| Context Mesh混在MCP | `http://localhost/mcp/agent-mcp-e2e-p1-mixed` | Product API＋remote Weather MCP、実登録・読取往復確認済み |
| 専用Context Mesh参照MCP | `http://localhost/mcp/agent-mcp-e2e-p1-mixed` | 6 APIの参照/試算17＋remote Weather meta4。catalog21、更新15除外。[profile/検証](docs/testing/p4/README.md#sourceの参照制限と実mcpを確認する) |
| 標準GatewayのP1 MCP Proxy | `http://localhost/mcp/e2e-weather-proxy-canary` | 専用canary Route |
| 共有AI Gateway | `https://localhost:17443` | 既存共有DP2.3.2。開発証明書の信頼は環境ownerが管理 |
| 専用AI Gateway2.3.3 | `http://e2e-ai-gateway.agent-mcp-e2e-demo.svc.cluster.local:8000` | クラスタ内部のみ。CP/DPとGuide canary接続済み。実Model結合は後続 |
| 専用OTLP receiver | `http://e2e-alloy.agent-mcp-e2e-demo.svc.cluster.local:4318` | `/v1/logs`・`/v1/traces`。保護したemitter契約で送る |
| 専用Tempo | `http://e2e-tempo.agent-mcp-e2e-demo.svc.cluster.local:3200` | Grafana **Agent MCP E2E Traces**から照会。[P3手順](docs/testing/p3/README.md) |
| Guide protocol canary | `http://insurance-guide.agent-mcp-e2e-demo.svc.cluster.local:8000`、`http://weather-guide.agent-mcp-e2e-demo.svc.cluster.local:8000` | 内部Card/A2Aのみ。`AGENT_MODE=canary`、LLM/MCP/API呼出し0。専用Konnect Agent2件登録済み、Gateway越し10検証成功 |
| Insurance Guide登録 | `https://localhost:17443/workshop/agents/insurance` | A2A proxy。転送先Guide未起動 |
| Weather Guide登録 | `https://localhost:17443/workshop/agents/world-weather` | A2A proxy。転送先Guide未起動 |
| Insurance Conversion MCP | `https://localhost:17443/workshop/mcp/insurance` | key-auth/ACL、2 Tool |
| Weather Conversion MCP | `https://localhost:17443/workshop/mcp/world-weather` | key-auth/ACL、2 Tool |
| Weather API | `http://localhost/mock-api`、health `/mock-api/health` | ローカルの合成API |
| Insurance Product読取 | `http://localhost/products` | Host header `host.docker.internal` を付けたローカルGateway経由のProduct読取 |
| Insurance各API（Pod内） | `http://SERVICE.insurance.svc.cluster.local:8000` | SERVICEは `customer/product/application/policy/claim/simulation`。ブラウザから直接到達しない |

### 認証情報の扱い

- Guide/Conversion MCPはIdentity Provider `codex-pro-key-auth`、header **`X-Local-Gateway-Key`** を使います。Agent/MCPのcaller ACLは `codex-pro-clients`、MCP Tool側にもACLがあります。
- 実行用keyは環境ownerが権限を割り当てた既存Consumerから供給します。UI/Agentのサーバー側runtimeへ渡し、値をREADME・Git・ブラウザbundleへ置きません。
- Konnect管理用PATは既存のsecret保管先から管理CLIの環境へ供給します。Runtime用headerに管理PATを流用しません。
- 現在のURLや登録状態は起動/認可/最終E2E成功の保証ではありません。[検証の案内](docs/testing/README.md)で確認範囲を選びます。

## 2つの既存ユースケース

| シナリオ | 入力例と示す価値 | 詳細 |
|---|---|---|
| World Weather | 100都市・12,000件のfixtureから3月の平均気温Top5を集計。APIへの反復呼出しと集計をCode Mode内で行う | [Weather検証](docs/testing/scenarios/TEST_WORLD_WEATHER.md) |
| Insurance | 6 API・32 Toolから商品・申込・契約・請求を結び付け、成立率や支払額を集計。保険料試算も扱う | [Insurance検証](docs/testing/scenarios/TEST_INSURANCE.md) |

fixtureは合成データです。Weatherの3月集計が対象にするのは1,000件で、12,000件すべてを毎回LLMへ渡す対照実験を行ったという意味ではありません。Insuranceは個別行を返せるAPIも含み、全経路で生データが出ない保証は付けていません。

## 既存デモを試す最短経路

1. DockerとMinikube、kubectl、Helm、利用可能なKonnect環境を用意します。ローカルUIを使う場合はNode.js 22とnpmも必要です。
2. [運用ガイド](docs/testing/OPERATIONS.md)の順でGateway、Weather API、必要ならInsurance、MCP定義、UIを準備します。
3. 既存環境がある場合は再構築せず、[検証手順](docs/testing/INSTRUCTIONS.md)のhealth/MCP確認から始めます。
4. `http://localhost/chat-ui`、またはローカル開発UIの `http://localhost:3000/chat-ui` を開きます。
5. [実演台本](docs/DEMO.md)の質問を送り、[期待値とログ](docs/testing/README.md)を確認します。

モデル利用権限と認証は環境の管理者から取得します。新E2E構成の供給元はKongAIです。外部LLMへの送信は料金を伴う場合があります。起動command・変数・責任範囲は運用ガイドにまとめています。

## リポジトリの配置

| パス | 内容 |
|---|---|
| `chat-ui/` | Next.js、Vercel AI SDK、MCP client。サーバー側で認証とTool呼出しを扱う |
| `mock-api/` | Weather API、OpenAPI、決定論的なfixture |
| `deploy/` | Operator、API、UI、既存ログ基盤の手順・manifest |
| `docs/` | 構成・状態・台本・運用・検証、設計要件、ADR |
| `docs/testing/p1/` | E2E拡張の成立性確認と登録template |
| `scripts/`・`tests/` | 基準値取得と限定検証 |
| `docs/assets/diagrams/` | 図のJSON IR、HTML、PNG |

開発時の判断は[Design Brief](docs/development/design-brief.md)と[ADR](docs/development/decisions/)を参照します。[Code Mode調査](docs/development/history/CODE_MODE.md)と[ローカル単体検証](docs/testing/code-mode/CODE_MODE_LOCAL_TEST.md)は過去の技術資料です。現在の提供状況・具体版は[実装状況](docs/testing/STATUS.md)を正本にします。

