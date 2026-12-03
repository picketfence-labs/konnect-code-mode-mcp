# konnect-code-mode-mcp

> English: [README.en.md](README.en.md)

Kong Konnect Context MeshとCode Modeを使い、AI AgentがAPIの大量データをサーバー側で集計し、必要な結果だけを受け取るローカルデモです。World WeatherとInsuranceの2つのユースケースを、ブラウザのChat UIから試します。

現在は、この既存デモへA2A委譲・LLM保護・全hop観測・モデル切替を追加するAgent MCP End-to-End構成を開発しています。既存の直接MCP経路と、採用済みだが実装途中のE2E構成を分けて説明します。

## 最初に確認すること

| 目的 | 読む文書 |
|---|---|
| 全体像と実行場所を把握する | [構成説明](docs/ARCHITECTURE.md) |
| 今できること・未実装・対象版を確認する | [実装状況](docs/STATUS.md) |
| デモの説明順と質問例を見る | [実演台本](docs/DEMO.md) |
| 構築・設定・停止・再開する | [運用ガイド](docs/OPERATIONS.md) |
| 動作と証拠を確かめる | [検証ガイド](docs/TESTING.md)・[検証手順](INSTRUCTIONS.md) |

## 全体像

[![Agent MCP End-to-Endの採用設計。完成済み環境の図ではありません。](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

利用者の質問を対話Agentが受け、別の業務AgentへA2Aで委譲する構成です。業務AgentはContext Mesh経由でAPI/MCPを使い、AI Gateway経由でLLMを使います。Konnectは管理面、Mac上のMinikubeを中心とするローカル環境は実行面です。既存Chat UIは現在、別Agentを介さず2つのMCP Serverへ直接接続します。

## 2つの既存ユースケース

| シナリオ | 入力例と示す価値 | 詳細 |
|---|---|---|
| World Weather | 100都市・12,000件のfixtureから3月の平均気温Top5を集計。APIへの反復呼出しと集計をCode Mode内で行う | [Weather検証](TEST_WORLD_WEATHER.md) |
| Insurance | 6 API・32 Toolから商品・申込・契約・請求を結び付け、成立率や支払額を集計。保険料試算も扱う | [Insurance検証](TEST_INSURANCE.md) |

fixtureは合成データです。Weatherの3月集計が対象にするのは1,000件で、12,000件すべてを毎回LLMへ渡す対照実験を行ったという意味ではありません。Insuranceは個別行を返せるAPIも含み、全経路で生データが出ない保証は付けていません。

## 既存デモを試す最短経路

1. DockerとMinikube、kubectl、Helm、利用可能なKonnect環境を用意します。ローカルUIを使う場合はNode.js 22とnpmも必要です。
2. [運用ガイド](docs/OPERATIONS.md)の順でGateway、Weather API、必要ならInsurance、MCP定義、UIを準備します。
3. 既存環境がある場合は再構築せず、[検証手順](INSTRUCTIONS.md)のhealth/MCP確認から始めます。
4. `http://localhost/chat-ui`、またはローカル開発UIの `http://localhost:3000/chat-ui` を開きます。
5. [実演台本](docs/DEMO.md)の質問を送り、[期待値とログ](docs/TESTING.md)を確認します。

モデル利用権限と認証は環境の管理者から取得します。新E2E構成の供給元はKongAIです。外部LLMへの送信は料金を伴う場合があります。起動command・変数・責任範囲は運用ガイドにまとめています。

## リポジトリの配置

| パス | 内容 |
|---|---|
| `chat-ui/` | Next.js、Vercel AI SDK、MCP client。サーバー側で認証とTool呼出しを扱う |
| `mock-api/` | Weather API、OpenAPI、決定論的なfixture |
| `deploy/` | Operator、API、UI、既存ログ基盤の手順・manifest |
| `docs/` | 構成・状態・台本・運用・検証、設計要件、ADR |
| `docs/e2e/` | E2E拡張の成立性確認と登録template |
| `scripts/`・`tests/` | 基準値取得と限定検証 |
| `assets/diagrams/` | 図のJSON IR、HTML、PNG |

開発時の判断は[Design Brief](docs/design-brief.md)と[ADR](docs/decisions/)を参照します。[Code Mode調査](CODE_MODE.md)と[ローカル単体検証](CODE_MODE_LOCAL_TEST.md)は過去の技術資料です。現在の提供状況・具体版は[実装状況](docs/STATUS.md)を正本にします。

