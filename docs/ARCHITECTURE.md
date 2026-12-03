# デモのアーキテクチャ

> English: [ARCHITECTURE.en.md](ARCHITECTURE.en.md)

このページでは、このrepoの既存デモとAgent MCP End-to-End拡張の関係、構成要素、実行場所、処理の流れを説明します。実装状況と版は[STATUS](testing/STATUS.md)、起動や終了は[OPERATIONS](testing/OPERATIONS.md)を参照してください。

## 実登録と図の役割名を区別する

現行AI Gatewayの登録名はInsurance Guide (demo)とWeather Guide (demo)、両MCPはConversion Listenerです。これらの登録は共有 `local-ai-gateway` に収容されています。Gateway本体とGuide登録は別Worktree管理、MCP 2件の宣言と管理namespaceは本repoへ移管済みです。図のA/BはUIと委譲先の役割名で、二つのGuideをAとBに一対一対応させません。標準Gateway/Context Meshの生成MCPは別の機能・別のendpointです。現在の登録・入口・認証は[READMEの環境表](../README.md#現在の環境とアクセス先)を参照します。

## 現在の実配置

[![現在の実配置と登録](assets/diagrams/current-deployment.png)](https://picketfence-labs.github.io/diagrams/9117547914a2/)

Guide登録と実行体、Conversion ListenerとContext Mesh生成MCPを分けて示します。以下の俯瞰図は今後の専用E2Eの採用案です。

## 主役と実行環境

[![採用設計の俯瞰。A2Aと全観測は実装途中。](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

左から利用者、対話Agent A、業務Agent Bへ進みます。Agent Bは上のLLM経路と右のTool経路を使い、下の観測基盤で実行を確認します。Konnectは設定・生成・費用分析を担うSaaSの管理面です。囲みはMac上のローカル実行領域で、Minikubeを中心に構成します。専用AI Gatewayの具体的なPod/Container配置は未固定です。

図は両Agentの共用LLMをB側の矢印で、全hopの観測を一本の代表矢印で示します。Agent Bがすべてのログを中継する意味ではありません。Kong OperatorとOTel Operatorは独立したcontrollerです。Konnect同期はKong側、Python SDK注入はOTel側の役割です。

## 現在と追加構成

| 要素 | 役割と場所 | 現在地 |
|---|---|---|
| Chat UI | Minikube `demo`、またはMacのNext.jsサーバー。ブラウザは表示、サーバー側がLLM/MCPを呼ぶ | 既存 |
| Agent B / A2A | 対話とは別プロセスでTaskを実行 | 未実装 |
| 標準Kong Gateway | Minikube `default`。MCP入口と通常MCP Proxyを提供 | 既存＋Proxy限定実証 |
| 生成MCP Server | Konnectが生成するFastMCP。runnerがコードを起動しCode Modeを実行 | Weather/Insuranceは既存。混在Serverも実登録・読取往復済み |
| Weather API | Minikube `demo`、合成の都市・気温データ | 既存 |
| Insurance APIs | Minikube `insurance`、6つの業務API | 既存 |
| AI Gateway | 両AgentのLLM入口、3段guardとモデル切替 | 実Plugin＋stubの限定実証。本配置は未実装 |
| KongAI / Lakera | クラスタ外のモデル供給・guard評価 | 新構成での実呼出しは未受入 |
| Kong / OTel Operator | Minikubeのcontroller。DP/MCPの管理と対象SDK注入を分担 | 既存Kong、追加OTel導入済み |
| 観測基盤 | Lokiに本文、Tempoにtrace、Grafanaで相互参照、Alloyで収集 | 旧Loki/Promtail/Grafanaは既存。新経路は未実装 |

## Toolと業務データの流れ

[![API Sourceとremote MCP Sourceを束ねる経路。](assets/diagrams/e2e-tool-path.png)](https://picketfence-labs.github.io/diagrams/7bc859f8b7c9/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

既存UIはWeatherとInsuranceの2つのMCP Serverに直接接続します。拡張構成では、Agent AがA2AでAgent Bへ委譲し、Agent Bが新しい混在MCP Serverを使います。InsuranceはOpenAPIに基づくAPI Source、Weatherは標準GatewayのMCP Proxy経由のremote MCP Sourceです。登録確認ではInsurance Product APIの1 Sourceを対照にし、6 API全体の新結合受入は後段です。

MCPの外向きToolは `list_tools` / `search` / `get_schema` / `execute` です。Agentが目的のAPI Toolを探し、schemaを確認してから、Code Modeのsandbox内でAPI呼出しと集計を行います。質問ごとに新しいPodを作る方式ではありません。Source付きのTool名はdiscovery結果から取得します。

標準Gateway 3.xとAI Gateway 2.xは別の役割です。Weatherには標準Gatewayの通常 `ai-mcp-proxy` を使います。AI GatewayのMCP entityをContext Mesh Sourceにできると解釈しません。

## LLM保護とモデル切替

[![要求と応答でSanitizerをLakeraより先に処理する。](assets/diagrams/e2e-llm-guards.png)](https://picketfence-labs.github.io/diagrams/d4cf730f155e/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

要求は入力Sanitizer→Lakera→出力Sanitizer段→KongAIの順、応答はその逆です。出力は戻り方向でSanitizer→Lakeraとなります。3つの論理Route段を分ける方式で、3台のGatewayが必須という意味ではありません。追加local hopは2回、実LLM呼出しは1回です。wrapper段とProvider段のusage/costを分ける受入が残ります。

最初の保証対象はbuffered応答です。実分類backend、実Lakera、逐次SSE、保護した保存先での拒否・障害時の受入は未完了です。このLLM経路だけでA2A/MCP/APIの全本文が保護されるとは扱いません。

KongAIはModelsの `labels.source=kongai` を対象にします。開始はGemini、切替はClaude Opus、最後にGeminiへ戻す計画です。切替時はAgentのendpoint・論理Model・コード・env・imageを維持し、専用sliceのprovider/targetだけをkongctlで変更します。alias・価格・利用枠・tool/usage互換は実行前に確認します。共有Modelsは上書きしません。

## 管理・ログ・費用・trace

[![管理と観測は業務要求の通信経路とは別に扱う。](assets/diagrams/e2e-control-observability.png)](https://picketfence-labs.github.io/diagrams/8adf686f2f45/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

Konnectが生成したコードをinit containerが取得し、runnerが起動します。生成app.pyは直接編集しません。Kong OperatorがDP/MCPを管理し、OTel OperatorがProject labelとnamespace条件に合うPython workloadへSDKを注入します。Operator導入済みは、既存MCPすべてが計装済みという意味ではありません。

| 確認先 | 見る情報 |
|---|---|
| Konnect | モデル・token・費用帰属・Gateway分析 |
| Loki | 保護した要求/応答本文、拒否・障害、切捨て |
| Tempo | 同一trace内のspanと実parent、処理時間 |
| Grafana | LokiとTempoの相互参照 |
| Alloy | log/OTLPの収集と転送 |

E2E traceの目標はUI→Agent A→A2A→Agent B→MCP→APIとLLM呼出しです。現在の限定実証はMCP→API→OTLP sinkの区間で、全経路やTempoまでの受入ではありません。run IDの一致だけを単一traceと呼びません。元PII・credentialを保存前に除去し、保持期間と本文サイズは実装時に固定します。

## 編集正本と管理責任

アプリsourceは `chat-ui/` と今後のAgent service、稼働宣言は `deploy/`、新AI entityはkongctl宣言で管理する計画です。Konnectの通常のSource/Server登録は管理者のUI手順を使います。12/3のP1では `config/context-mesh/p1-mixed.json` と限定bootstrap scriptから専用Source/interface/mappingをAPI登録した実績があり、通常UI手順との違いを検証記録に残しています。生成コードはOperatorへ渡します。同じ資源に複数writerを重ねません。具体ID・秘密・実環境receiptは公開文書へ含めません。

読む順: [状態と版](testing/STATUS.md) → [実演台本](DEMO.md) → [運用](testing/OPERATIONS.md) → [検証](testing/README.md)。判断の背景は[Design Brief](development/design-brief.md)と[ADR](development/decisions/)、限定実証の詳細は[E2E作業入口](testing/p1/README.md)から参照できます。

