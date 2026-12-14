# デモのアーキテクチャ

> English: [ARCHITECTURE.en.md](ARCHITECTURE.en.md)

このページでは、このrepoの既存デモとAgent MCP End-to-End拡張の関係、構成要素、実行場所、処理の流れを説明します。実装状況と版は[STATUS](testing/STATUS.md)、起動や終了は[OPERATIONS](testing/OPERATIONS.md)を参照してください。

## 役割とKonnect登録名の対応

旧資料の「対話Agent A」はChat UIサーバー側の対話・委譲処理、「業務Agent B」は2つの業務Guideをまとめた役割表現です。InsuranceとWeatherをA/Bへ一対一対応させません。

| 要素・登録名 | 役割 | 現在の実装と目標 |
|---|---|---|
| Chat UIの対話処理 | 利用者と会話し、必要なGuideへ委譲して回答をまとめる | 現在はNext.jsからLLM/MCPへ直接接続。A2A委譲は未実装。独立した第3のKonnect Agentが登録済みという意味ではない |
| Insurance Guide (demo) | 保険の業務Agent、A2Aの委譲先 | `workshop-insurance-agent` として登録済み。本体未起動。Context Mesh経由の保険Tool利用を結合する |
| Weather Guide (demo) | 気象の業務Agent、A2Aの委譲先 | `workshop-world-weather-agent` として登録済み。本体未起動。Context Mesh経由のWeather Tool利用を結合する |

必要なChat UI改変やAgent追加は許容します。構成数や既存画面の無変更を目的にせず、一つの会話から委譲・結果・失敗を追えるUX、適切な通信方式、観測と実演の成立を優先します。今回の変更は資料の修正であり、runtimeを配置したりAgentを追加したりはしません。

現在の2 Guide登録とConversion Listener2件は共有 `local-ai-gateway` に収容されています。MCP2件の管理namespaceは本repoへ移管済みですが、収容先・旧URLは残ります。標準Gateway/Context Mesh生成MCPとは別の経路です。[READMEの環境表](../README.md#現在の環境とアクセス先)に実入口と認証方式をまとめています。

## 2つのGatewayとKubernetesの配置

2026-12-03に利用者が**同じMinikube内のDP1（Kong Gateway 3.15）とDP2（AI Gateway 2.3.3）**を承認しました。12/4に専用DP2の配備・接続を確認しました。Guide本体と通信結合は未完了です。

| 要素 | 目標の配置と責務 | 状態 |
|---|---|---|
| 標準Kong Gateway 3.15 | Kubernetes、既存`default`。Context Mesh生成MCPの入口、Weather MCP Proxy、UI/APIのHTTP入口 | 既存DP。MCP/Proxyの有限実証済み |
| 専用AI Gateway 2.3.3 | Kubernetes、専用`agent-mcp-e2e-demo`。A2A Agent入口、LLM保護・モデル切替・費用帰属 | 12/4専用CP/DP配備済み、Pod Ready・Node Fully Compatible。Agent/Model設定は未実装 |
| Chat UIの対話処理 | Kubernetesの既存`demo` Deploymentを拡張。一つの画面でGuideへ委譲する | 既存UIは配置済み。A2A結合は未実装 |
| Insurance Guide / Weather Guide | Kubernetes、専用namespaceの別Deployment/Service。自作imageをghcrへ置き、検証済みdigestで固定 | protocol canaryはReady、A2A両版の直接試験成功。[P4](testing/p4/README.md)。正式ghcr/LLM/MCP結合は未完了 |
| Context Mesh生成MCP / 業務API / 観測 | Kubernetes。生成MCPはKong Operator管理、業務/観測はrepoのmanifest管理 | 既存と後続追加を区別 |
| Konnect / KongAI / Lakera | クラスタ外の管理SaaS・モデル供給・guard評価 | 外部接続の認証/送信/費用は既存の受入条件に従う |

### 2DPを通る通信

| 経路 | 通信方式・担当 |
|---|---|
| ブラウザ → DP1のUI入口 → Chat UI | HTTP。利用者は一つの画面で操作する |
| Chat UI → DP2 → Insurance Guide／Weather Guide | A2A over HTTP。DP2がAgentの入口を提供する |
| 各Guide・Chat UI対話処理 → DP2 → KongAI | OpenAI互換HTTP。3段の入力/出力guardとモデル切替をDP2内に置く |
| 各Guide → DP1 → Context Mesh生成MCP | MCP over HTTP。生成MCPはDP1とは別PodでCode Modeを実行する |
| 生成MCP → Insurance API／DP1のWeather Proxy → Weather MCP → API | HTTP API／remote MCP。API SourceとMCP Sourceを混在させる |
| UI・DP1・DP2・Guide・MCP・API → 観測基盤 | 保護した本文logとOTLP。Loki/TempoをGrafanaから相互参照する |

3段guardは**同じDP2内の論理Route段**です。3台のAI Gatewayや3つのdata planeを追加する構成ではありません。図のユーザー→UIはDP1のHTTP公開入口を省略した論理表現です。Weather ProxyもDP1内のRouteで、別DPを意味しません。

このデモは、文書化されたContext MeshのKong Gateway control plane＋Operatorの配備経路と、独立AI Gateway 2.xのモデル/Policy/費用管理を組み合わせます。生成MCPとAI GatewayのネイティブMCP entityは別資源です。AI Gatewayへの直接配備や前段MCP転送の一般的な可否は、この2DP採用とは分けます。単一DPへの変更は今回の実装依存にせず、[ADR0010](development/decisions/0010-two-dataplanes-kubernetes.md)に判断をまとめます。

[Context Meshの制約とAI MCPとの差](https://developer.konghq.com/context-mesh/)・[AI GatewayのKubernetes配備](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/)を原文で確認しました。後者はKonnect接続構成でKong Operator 2.3+/AI Gateway 2.0+を記載します。オンプレcontrol planeのTech Preview手順へ切り替える意味ではありません。現行のAI entity writerはkongctlを維持し、Operatorと同じ資源へ二重applyしません。

[配置・image・writerの契約](development/kubernetes-target.md)でghcrと段階的な配備条件を定義します。下の「現在の実配置」は移行前の観測であり、共有開発用Docker Gatewayを専用Kubernetes DPの配置済み証拠にしません。

## 現在の実配置

[![現在の実配置と登録](assets/diagrams/current-deployment.png)](https://picketfence-labs.github.io/diagrams/9117547914a2/)

Guide登録と実行体、Conversion ListenerとContext Mesh生成MCPを分けて示します。以下の俯瞰図は承認済みの専用E2E構成です。本配備の完了を示す図ではありません。

## 主役と実行環境

[![承認済み2DP構成。A2Aと全観測は実装途中。](assets/diagrams/e2e-whole-system.png)](https://picketfence-labs.github.io/diagrams/fe9c078f945b/)

中央の共通軸にDP2とDP1を寄せ、左右に独立したGuideを置いています。 接続性を主役とし、各箱は必要な文字量まで幅を詰めています。Insurance APIs・Weatherは小さな終点として、Alloyは収集元と収集・転送を二段に分けて示し、矢印とラベルの余白を優先します。下段のMCPとAPI/MCP Sourceには、方向とラベルを読める余白を確保しています。

画像をクリックするとArchifyのインタラクティブ図を開きます。

左から利用者、Chat UIの対話処理、業務Guideへ進みます。Insurance Guide（保険）とWeather Guide（気象）は個別のAgentコンポーネントです。それぞれがDP2経由のA2A委譲・LLMと、DP1経由のMCPを使います。両Gatewayは同色とし、役割はDP1/DP2のラベルで区別します。Konnectは設定・生成・費用分析を担うSaaSの管理面です。囲みは同じMinikubeクラスタです。標準Gateway、専用AI Gateway、Chat UI、両Guide、生成MCP、API、観測をすべてKubernetesへ配置します。クラスタ外は利用者のブラウザとKonnect/KongAI/Lakeraです。

図は各GuideのA2A・LLM・MCPを個別に示します。Grafana Alloyを独立した収集コンポーネントとして示し、収集元にUI・DP1・DP2・両Guide・MCP・APIを明記します。各runtimeの保護済みログとOTLPをAlloyへ集め、ログはLoki、spanはTempoへ転送します。Loki・Tempo・Grafanaは「保存・可視化」の箱にまとめています。俯瞰図では各収集元からAlloyへの個別配線を省略し、観測詳細図で示します。新収集経路はP3の実装・受入予定です。A2A矢印はGatewayのAgent転送入口を含む論理経路で、Guide本体との接続先は配備時に確定します。Kong OperatorとOTel Operatorは独立したcontrollerです。Konnect同期はKong側、Python SDK注入はOTel側の役割です。

## 現在と追加構成

| 要素 | 役割と場所 | 現在地 |
|---|---|---|
| Chat UI | Minikube `demo`、またはMacのNext.jsサーバー。ブラウザは表示、サーバー側がLLM/MCPを呼ぶ | 既存 |
| Insurance Guide / Weather Guide | Kubernetesの別Deployment、ghcr image。A2Aで保険/気象Taskを受ける | 登録済み、本体とA2A結合は未実装 |
| 標準Kong Gateway | Minikube `default`。MCP入口と通常MCP Proxyを提供 | 既存＋Proxy限定実証 |
| 生成MCP Server | Konnectが生成するFastMCP。runnerがコードを起動しCode Modeを実行 | Weather/Insuranceは既存。混在Serverも実登録・読取往復済み |
| Weather API | Minikube `demo`、合成の都市・気温データ | 既存 |
| Insurance APIs | Minikube `insurance`、6つの業務API | 既存 |
| AI Gateway | 専用Kubernetes DP。対話処理/両GuideのLLM入口、A2A転送、3段guardとモデル切替 | 専用CP/DP配備・接続済み。guardは実Plugin＋stubの限定実証で、実Model結合は未実施 |
| KongAI / Lakera | クラスタ外のモデル供給・guard評価 | 新構成での実呼出しは未受入 |
| Kong / OTel Operator | Minikubeのcontroller。DP/MCPの管理と対象SDK注入を分担 | 既存Kong、追加OTel導入済み |
| 観測基盤 | Lokiに本文、Tempoにtrace、Grafanaで相互参照、Alloyで収集 | 専用Alloy/Tempo基盤と隔離MCP/APIの実trace保存を確認。[P3](testing/p3/README.md)。全hop接続は未完了 |

## Toolと業務データの流れ

[![API Sourceとremote MCP Sourceを束ねる経路。](assets/diagrams/e2e-tool-path.png)](https://picketfence-labs.github.io/diagrams/7bc859f8b7c9/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

既存UIはWeatherとInsuranceの2つのMCP Serverに直接接続します。拡張構成では、Chat UIの対話処理がGatewayのAgent入口を通じてInsurance Guide／Weather GuideへA2A委譲し、Guideが混在MCP Serverを使います。InsuranceはOpenAPIに基づくAPI Source、Weatherは標準GatewayのMCP Proxy経由のremote MCP Sourceです。登録確認ではInsurance Product APIの1 Sourceを対照にし、6 API全体の新結合受入は後段です。

MCPの外向きToolは `list_tools` / `search` / `get_schema` / `execute` です。Agentが目的のAPI Toolを探し、schemaを確認してから、Code Modeのsandbox内でAPI呼出しと集計を行います。質問ごとに新しいPodを作る方式ではありません。Source付きのTool名はdiscovery結果から取得します。

標準Gateway 3.xとAI Gateway 2.xは別の役割です。Weatherには標準Gatewayの通常 `ai-mcp-proxy` を使います。AI GatewayのMCP entityをContext Mesh Sourceにできると解釈しません。

## LLM保護とモデル切替

[![要求と応答でSanitizerをLakeraより先に処理する。](assets/diagrams/e2e-llm-guards.png)](https://picketfence-labs.github.io/diagrams/d4cf730f155e/)

画像をクリックするとArchifyのインタラクティブ図を開きます。

要求は入力Sanitizer→Lakera→出力Sanitizer段→KongAIの順、応答はその逆です。出力は戻り方向でSanitizer→Lakeraとなります。3つの論理Route段を分ける方式で、3台のGatewayが必須という意味ではありません。追加local hopは2回、実LLM呼出しは1回です。wrapper段とProvider段のusage/costを分ける受入が残ります。

最初の保証対象はbuffered応答です。実分類backend、実Lakera、逐次SSE、保護した保存先での拒否・障害時の受入は未完了です。このLLM経路だけでA2A/MCP/APIの全本文が保護されるとは扱いません。

KongAIはModelsの `labels.source=kongai` を対象にします。開始はGemini、切替はClaude Opus、最後にGeminiへ戻す計画です。切替時はAgentのendpoint・論理Model・コード・env・imageを維持し、専用sliceのprovider/targetだけをkongctlで変更します。alias・価格・利用枠・tool/usage互換は実行前に確認します。共有Modelsは上書きしません。

## 通信方式と観測点

| 経路 | 通信形態 | 観測する情報 | 現在地 |
|---|---|---|---|
| ブラウザ → Chat UI | HTTP、UI応答ストリーム | 会話turn、進行・結果・エラー | 既存。新しい委譲UXは未結合 |
| Chat UI対話処理 → Gateway Agent入口 → Guide | A2A over HTTP(S) | 委譲先名、Task、要求/応答、所要時間、親子span | 入口のa2a登録のみ。Guide本体と結合は未実装 |
| Insurance/Weather Guide → Context Mesh | MCP over HTTP | meta-tool、引数/結果の保護した本文、実行span | 混在MCPは読取往復済み。Guide接続は未実装 |
| 生成MCP → Insurance API／Weather MCP Proxy | HTTP API／remote MCP | API操作、MCP Tool、status、結果、親子span | Product healthとWeather集計の限定実証 |
| Chat UI対話処理・各Guide → AI Gateway → KongAI | OpenAI互換HTTP | model/usage/cost、保護したLLM本文、span | 3段guardはbufferedのstub実証。実モデルと逐次SSEは未受入 |
| 各runtime → 観測基盤 | log収集・OTLP | run/trace/request/agentの対応、欠測・切捨て | MCP→API→OTLPは実証済み。全hop/Loki/Tempo結合は後段 |

A2AはAgentへの仕事の委譲、MCPはTool探索・実行、HTTP APIは業務操作に使います。俯瞰図のA2A矢印はGatewayの転送入口を含めた集約表現です。専用AI GatewayとGuideの配置先はKubernetesに固定しました。実image/digest・認証・readiness・親子traceの受入をもって通信成立を確認し、登録名だけでは判定しません。

## デモのUXと受入条件

- 利用者は一つのChat UIで質問し、必要なGuideだけへ委譲される。保険/気象のためにURLやプロトコルを手動で切り替えない。
- 画面で委譲先、進行、回答、拒否・障害を理解できる。Guideの登録だけでなく実Taskの成功を確認する。
- A2A/MCP/API/LLMの処理を同じ実行へ対応づけ、本文ログ、実parentを持つtrace、モデルusage/costをそれぞれ確認する。
- Gemini→Opus→GeminiではAgent側の接続契約を維持する。必要なUI改変やAgent追加はデモ成立の手段として扱い、未検証のSSEや全hop保護を完成扱いにしない。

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

E2E traceの目標はブラウザ→Chat UIの対話処理→A2A入口→Insurance Guide／Weather Guide→MCP→APIと各LLM呼出しです。現在の限定実証はMCP→API→OTLP sinkの区間で、全経路やTempoまでの受入ではありません。run IDの一致だけを単一traceと呼びません。元PII・credentialを保存前に除去し、保持期間と本文サイズは実装時に固定します。

## 編集正本と管理責任

アプリsourceは `chat-ui/` と今後のAgent service、稼働宣言は `deploy/`、新AI entityはkongctl宣言で管理する計画です。Konnectの通常のSource/Server登録は管理者のUI手順を使います。12/3のP1では `config/context-mesh/p1-mixed.json` と限定bootstrap scriptから専用Source/interface/mappingをAPI登録した実績があり、通常UI手順との違いを検証記録に残しています。生成コードはOperatorへ渡します。同じ資源に複数writerを重ねません。具体ID・秘密・実環境receiptは公開文書へ含めません。

読む順: [状態と版](testing/STATUS.md) → [実演台本](DEMO.md) → [運用](testing/OPERATIONS.md) → [検証](testing/README.md)。判断の背景は[Design Brief](development/design-brief.md)と[ADR](development/decisions/)、限定実証の詳細は[E2E作業入口](testing/p1/README.md)から参照できます。

