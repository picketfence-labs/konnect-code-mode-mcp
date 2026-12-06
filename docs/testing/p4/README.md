# GuideのA2A互換canaryを準備する

> English: [README.en.md](README.en.md)

Insurance GuideとWeather Guideを別runtimeへ配備する前に、A2Aの通信契約を確かめるP4入口です。稼働中は**protocol canary**で、LLM・MCP・業務APIを呼びません。source0.2.0には[明示モデル/MCP runtime](model-runtime.md)を追加し、固定fixtureとNode22 imageで20契約を確認しました。通常のChat UIはまだ既存経路です。

## 確認済みと適用待ち

| 対象 | 現在地 |
|---|---|
| SDK/HTTP host | `@a2a-js/sdk`1.3.0、Express5.3.0、Node22.23.5の非root imageで9契約成功 |
| 通信 | A2A0.3/1.0のCard、JSON-RPC通常応答、streamの進行→artifact→完了、固定エラー、0.3 Task取消し |
| 共通imageと2つの役割 | `services/guide-agent/`。各Deployment/Serviceは別。`GUIDE_ROLE`でInsurance/Weatherを選ぶ |
| Konnect宣言 | 既存専用GatewayへAgent2件CREATE、UPDATE/DELETE0のsaved planを本人承認後12/5に適用。Agent2件のreadbackと再plan変更0を確認 |
| Kubernetes | protocol canaryだけをMinikube cacheで配備済み。2 Deployment/ClusterIPがReady、UID10001・live image ID一致。正式Guideのghcr配布は未完了 |
| 全Agent機能 | GuideのLLM/MCP sourceはfixture20契約済み。UI sourceも限定結合済み。実Provider・MCP業務・稼働適用・保護/全hop・切替の受入は後続 |

これは新しい対話画面を追加する構成ではありません。既存Chat UIが対話を担い、2つのGuideがA2A委譲先になります。[全体構成](../../ARCHITECTURE.md)の名前と対応します。

## sourceと入力

- `services/guide-agent/src/guide-app.mjs`: SDKのCard/JSON-RPC/Task host。業務関数を注入する。
- `src/main.mjs`: `AGENT_MODE=canary`は`canary`/`health`以外の入力を拒否する。明示`live`は[別の設定契約](model-runtime.md)が必須で、稼働Podへは未適用。暗黙の実モデルfallbackはない。
- `GUIDE_ROLE`: `insurance`または`weather`。`AGENT_PUBLIC_BASE_URL`はGateway側の広告用base URL。credential、query、fragmentを拒否する。
- canonical Cardと旧`/.well-known/agent.json`の両入口を提供し、SDKの互換opt-inで内部の1.0型とwire0.3を変換する。
- runtimeはクラスタ内HTTP8000、UID10001、read-only root、ServiceAccount tokenなし。caller認証/モデル認証は後続の別previewで管理し、管理PATをPodへ渡さない。
- 最初のcanaryは外部公開しない内部入口で、Konnectのpayload loggingもfalse。新Model/Provider/Policy/credentialはこのplanに含めない。

## ローカル契約を再確認する

`services/guide-agent/`で固定lockを使います。実モデルの環境変数や管理PATをtest processへ渡しません。

```bash
npm ci --ignore-scripts --omit=optional --no-audit --no-fund
```

```bash
npm test
```

repo rootからplan guardを確認します。

```bash
python3 -B -m unittest discover -s tests/e2e/p4 -p 'test_*.py'
```

9件のA2A実HTTP契約と11件のモデル/MCP契約（計20件）、別のentrypoint mode/2役smoke、7件のPythonテストで共有Gateway/UPDATE/別namespace、新auth/raw本文ログ、重複/Model資源の混入を拒否することを確認します。ホストNode23.6.1の結果と、配備対象Node22.23.5 imageの結果を区別して記録します。

## 登録のpreview

既存のKonnect管理認証を使い、secret値を出力せず、`config/konnect/e2e-ai-gateway.yaml`と`e2e-guide-agents.yaml`だけを読みます。出力は新しいprivate directoryをGit外に指定します。

```bash
python3 scripts/e2e_p4_agent_plan.py --output-dir /private/tmp/e2e-agent-plan-01
```

helperは現在の専用Gatewayのownerを読み、各changeのnamespace・parent/protecting parent・type/名前・upstream/Route・payload loggingを照合します。`e2e-insurance-guide`と`e2e-weather-guide`のCREATE以外を拒否します。saved planの会話確認後にのみ、同じplanを適用します。

旧`local-ai-gateway`のGuide/Conversion Listenerや他のCodex/Claude経路はこのpreviewで更新しません。統計のfieldはschema上にあっても初回planに現れなかったため宣言から除外し、統計を有効化済みとは扱っていません。

## cacheによる限定canary

正式Guideのghcr digest契約は維持します。今回はLLM/MCP/APIを持たないprotocol fixtureのため、固定content IDから導いたtagを既存Minikubeへloadしました。新registry認証・公開をこの短い試験の前提にせず、`imagePullPolicy=Never`とlive config ID一致で照合する例外です。registry manifest digestとconfig IDは区別します。

```bash
python3 scripts/e2e_p4_guides_render.py --image agent-mcp-e2e-guide:p4-canary-SHORT_CONFIG_ID --local-image-id sha256:IMAGE_CONFIG_ID --output /private/tmp/e2e-guides-cache-01.json
```

placeholderは実測IDで置き換えます。schema/admissionのserver dry-run後に専用4資源だけを適用し、両RoleのCardと0.3/1.0直接通信4件、最終fixtureでは通常/逐次stream/取消しの10件が成功しました。`canary`は測定用に250msだけ中断可能な待機を持ち、進行通知が先着することを確認します。[結果](../evidence/p4-2026-12-04/README.md)。12/5に本人承認済みplanでAgent2件を登録し、実AI Gateway2.3.3越しでも同じ10件が成功しました。両Card、A2A0.3/1.0の通常応答・逐次stream、0.3取消しを確認。進行通知は4〜9ms、artifactは254〜260msで到着しました。初回のCard検証失敗と、その後の成功を[結果](../evidence/p4-2026-12-04/README.md)に分けて保存しています。

## imageとruntimeの準備

repo rootをcwd/contextにして共有runtimeコードを含めます。rootの`.dockerignore`で対象sourceを限定し、`.env*`・依存cache・生成物を除外します。固定Node22 digest、ignore-scriptsのnpm ci、UID10001を使い、管理/provider認証値はbuildへ渡しません。

```bash
docker build -f services/guide-agent/Dockerfile --tag agent-mcp-e2e-guide:p4-canary .
```

ghcrへの保存後に返された**manifest digest**でrenderします。ローカルimage config IDをregistry digestへ流用しません。下記の`VERIFIED_DIGEST`は実値に置き換えます。

```bash
python3 scripts/e2e_p4_guides_render.py --image ghcr.io/picketfence-labs/konnect-code-mode-mcp-guide@sha256:VERIFIED_DIGEST --output /private/tmp/e2e-guides-01.json
```

配備前に対象4資源の所有/不存在、image pull条件、server dry-runを確認します。既存namespaceや共有Gatewayは一括変更しません。配備後はPod Ready、両Card、通常/stream/cancelと、実AI Gateway2.3.3越しのwireを確認します。SDK単体の9成功をGateway互換の成功へ置き換えません。

## Sourceの参照制限と実MCPを確認する

12/5に本人承認済みのmapping5件と操作制限6件を専用MCPへ追加しました。既存API Source6件を再利用し、新Sourceは0件です。他のMCP ServerのSource定義/mappingは変更していません。

専用ServerはAPIのGET16操作＋非永続の試算POST1操作と、remote Weather MCPの4 meta-toolを公開します。外側のcatalogは21件、Code Modeの公開meta-toolは`execute/get_schema/list_tools/search`の4つです。作成/更新/削除15操作はcatalog/schemaと生成functionから除外され、旧Insurance Serverの32操作は維持されています。

欲しい状態は[参照profile](../../../config/context-mesh/e2e-readonly-profile.json)で管理します。実IDやcredential、適用済みreceiptをprofileへ入れません。新環境では既存SourceをMCP Serverへmapし、各Sourceの**Blocked capabilities**へprofileのpath/methodを設定します。制限はそのServerのmappingにだけ適用されます。[公式の設定方法](https://developer.konghq.com/context-mesh/mcp-servers/#set-up-blocked-capabilities)を参照してください。API適用の実IDと実行receiptは管理Projectのprivate記録です。

Sourceのcustom headersは暗号化保存されないため、API key・Bearer tokenなどを入れません。caller認証はAgent/UI→Gatewayのruntime Secret/headerで供給します。今回の参照API/remote Sourceのheadersは新規credentialを必要としません。

`services/guide-agent/`で固定lockをinstall後、repo rootから検証できます。次の既定はcatalogと禁止schemaだけを確認し、下流APIを実行しません。`MCP_HEADERS_JSON`を使う場合はGateway caller用の文字列headerオブジェクトを環境から供給します。

```bash
node tests/e2e/p4/source-readonly-probe.mjs --url=http://localhost/mcp/agent-mcp-e2e-p1-mixed
```

参照roundtripも実行する場合は次を使います。Product healthとWeather1都市・3月だけを取得し、repo内の独立fixtureから10件/平均11.09℃を照合します。モデル・管理API更新・顧客レコード取得はしません。

```bash
node tests/e2e/p4/source-readonly-probe.mjs --url=http://localhost/mcp/agent-mcp-e2e-p1-mixed --roundtrip
```

[適用結果](../evidence/p4-2026-12-04/source-activation-20261205.json)と[Guide SDK＋実MCPの限定結合](../evidence/p4-2026-12-04/guide-real-source-20261205.json)を区別します。後者はローカルA2A host/固定モデルを使い、各role3要求から実MCPの結果をartifactへ返しています。稼働Guideのimage/mode、実Provider/guard、全業務query/traceの受入は残ります。

## UIからのA2A委譲を検証する

UIのsourceは`CHAT_EXECUTION_MODE=a2a`でGuide委譲を選べます。既定`direct-mcp`と稼働UIは従来経路です。A2Aモードは`LLM_PROVIDER=openai-compatible`が必須で、Google直結へ暗黙fallbackしません。対話モデルには`insurance_guide`と`weather_guide`だけを提示し、Guide内でのMCP/業務処理は後続です。

`A2A_GATEWAY_BASE_URL`へ、サーバーから到達できる承認済み専用Gatewayのscheme/host/portを設定します。clientが`/e2e/agents/{role}/a2a/jsonrpc`を付けます。`A2A_HEADERS_JSON`はサーバー側Secret参照で供給し、URL/credentialをモデルの引数やブラウザへ渡しません。UIのLLM接続は既存`OPENAI_COMPATIBLE_*`の固定endpoint/論理Modelを使います。今回、live Model/credentialは配備していません。

A2AモードではAI SDK7.0.92の標準`simulateStreamingMiddleware`でモデル上流をbuffered JSONに揃え、UIのSSEとGuideの逐次進行を維持します。モデルtextは全体到着後に表示へ渡します。固定モデルfixtureがstreaming要求を拒否する条件でも両Guide経路が成功しました。実3段guard/Providerの受入は別です。

wireは実Gatewayで検証したA2A0.3 JSON-RPC/SSEを使用。進行通知をAI SDKのpreliminary tool resultとして同じ画面へ送り、Guide名・処理中・完了を表示します。停止/timeout/不完全streamでは取得済みTask IDへ`tasks/cancel`を送り、remoteの`canceled`を照合します。停止未確認は成功扱いしません。Task ID取得前の中断はremote停止を証明できません。120秒timeout、stream256KiB/結果64KiBの上限とredirect拒否を持ち、例外の生本文やURLをtool結果へ流しません。対話側は最大4step、モデルretry0です。

`chat-ui/`で`npm test`と型検査を行います。新クライアント6契約と既存2契約が対象です。buffer済みeventを停止後に処理し続けた初回失敗を回帰試験にしました。

```bash
npm test
```

```bash
./node_modules/.bin/tsc --noEmit --incremental false
```

実Gatewayとのsmokeは**配備済みGuideがprotocol canaryのままであること**を確認し、専用Gatewayへloopback19000のport-forwardを用意してから行います。repo rootから下記を実行します。先に`chat-ui/`で`npm run build`が必要です。harnessはstandaloneへのstatic/public assetコピー、固定ローカルモデルfixtureと隔離UIの起動、2Guideへの委譲、専用processの停止を行います。継承credentialとsourceの`.env.local`はruntimeへ渡しません。`--serve`を付けるとfixture UIを表示確認用に保持し、Ctrl-Cで停止します。

```bash
node tests/e2e/p4/ui-canary-smoke.mjs --gateway-base-url=http://127.0.0.1:19000
```

12/5はUI→固定モデルfixture→実Gateway→両Guide canaryの2経路が成功し、モデルfixture4要求・実Provider/業務API0を確認。新クライアントだけの実Gateway検証でも両Guideの進行/完了とremote取消し4件が成功しました。実KongAIとGuideのMCP業務機能、常設UIへの適用、全hop本文/親子trace、拒否/費用/切替の受入は残ります。

## 停止と後続

canaryの停止は専用2 Deploymentだけを対象にし、namespace/共有Operator/既存UI/APIを停止しません。Agent登録の撤去はruntime停止と別で、ownerとpreviewを確認して行います。Task stateはメモリ上で、Pod再作成により消えます。

先行protocol canaryでは実Provider/guard送信0件でした。12/6の独立したProvider試験は初回3 POSTの失敗後、下記の5 POST再実行で成功しました。モデル供給元は引き続き`source=kongai`、初期Gemini、同じ論理ModelをkongctlでOpusへ切り替える計画です。Model/Provider/auth/guardと実送信費用は具体planで別途確認し、ここで有効化しません。

公式根拠: [SDK1.3.0互換仕様](https://github.com/a2aproject/a2a-js/blob/v1.3.0/docs/compatibility-v0_3.md)、[公式server例](https://github.com/a2aproject/a2a-js/blob/v1.3.0/src/samples/agents/compat-v1-server/index.ts)。[P3観測基盤](../p3/README.md)・[検証全体](../README.md)へ戻ります。

## Konnect管理のKongAI認証preview

CPとDPライセンスは既存Konnect管理/自動供給を維持します。専用Store1＋Vault1＋Provider2は作成/readback済み。Secret2件は遅延環境参照で宣言し、既存共通キーから2secretを投入し、再実行/再plan0を確認。常設Modelは未配備で、実推論は下記Canaryだけです。[構成・確認・キー投入の境界](kongai-auth-preview.md)。

## Gemini実接続canaryの結果

12/6の再実行は5 POSTで合格。Geminiの通常応答・toy tool1回/結果17・数値usageを取得し、認証負例2件は401で拒否されました。初回失敗3件と合わせて累計8 POST、設定単価換算US$0.000969、実請求は未照合。認証宣言は不変で、反映待ち/401分類/累計上限の試験手順を修正しました。初回401の根本原因は未確定です。試験5資源と転送は撤去済み。[条件・実測・失敗履歴](provider-probe.md)。

## 常設化と実モデル結合の次の差分

[常設Model・保護経路・Guide/UI結合のpreview](live-integration-preview.md)で、21 CREATEのsaved plan、Agent2件の管理metadata/認証更新、Kubernetes差分、段階ごとの検証件数、Gemini最大96要求/US$10・Lakera最大200要求の提案を確認できます。提案段階で、適用・追加実送信はまだ行っていません。
