# 常設Model・保護経路・Guide/UI結合のpreview

> English: [live-integration-preview.en.md](live-integration-preview.en.md)

2026-12-06更新。**デモPII profileを本人が採用しました。Guide 2件の管理metadata追加はreadback済みで、URL・access・動作は不変です。更新した全planは21 CREATE／2 UPDATE／DELETE 0です。Model・Policy・通常UIの実適用、追加推論・Lakera Guard送信は0件です。** 実行範囲は下記の段階と上限で合意してから有効化します。[Canary結果](provider-probe.md)の8 POST枠は終了済みです。

## 現在地と今回の到達点

専用AI Gateway 2.3.3はReadyで、Model/Policyはともに0件でした。Insurance GuideとWeather GuideのPodはprotocol canaryです。通常UIは従来経路を使っています。既存KongAI Store/Vault/ProviderとGemini/Opus用secretは再利用します。

今回の到達点は、保護されたGeminiを同じ固定endpointと論理ModelでUIと両Guideから使い、実A2A、Context Mesh、合成業務APIまで結合することです。UIの進行/完了/拒否/取消し、実業務golden、UI/GuideのSDK起動を確認します。両Gatewayと本MCP/APIを含む全hop本文・traceの最終受入は[P3](../p3/README.md)との後続結合に残し、今回の親子traceだけで完了にしません。

## 固定する通信契約

UIとGuideはbase URLのpath `/e2e/llm/v1`と論理Model `e2e-chat`を使います。SDKが`/chat/completions`を付けます。入力は外側から入力Sanitizer、Lakera、Provider段へ進みます。戻りはProvider段の出力Sanitizer、Lakera、呼出し元の順です。3段は同じ専用DP内のloopback転送で、LLM上流は1回だけです。

| Model | 担当Policy | 転送先 | 認証・価格 |
|---|---|---|---|
| `e2e-chat` | `e2e-input-sanitizer`、INPUT | `e2e-guard`、loopback | UI/Guide Consumerだけ。relay価格field省略、実効費用は未確認 |
| `e2e-guard` | `e2e-lakera`、BOTH | `e2e-provider`、loopback | 内部hop Consumerだけ。relay価格field省略、実効費用は未確認 |
| `e2e-provider` | `e2e-output-sanitizer`、OUTPUT | KongAI `gemini/gemini-3.8-flash` | 内部hop Consumerだけ。実Provider価格だけを設定 |

Geminiの設定単価は入力US$0.75/出力US$3.75、cache read US$0.075、いずれも100万tokensあたりです。12/6のlive読取で`source=kongai`と前回bindingの一致を確認しました。Opusは候補情報の読取だけで、実送信は今回0件です。

LLM要求はbuffered Chat Completions、retry0、最大2048出力tokens、body最大64KiB、単一completionを対象にします。UIとA2AはSSEで進行を表示します。LLM本文は全体到着後に表示され、token単位の逐次表示は保証しません。tool/JSON構造と業務IDをSanitizerが壊さないことは先行試験の必須条件です。

caller headerは`E2E-Runtime-Key`を提案します。`X-`接頭を避け、Sanitizer RPCへの資格情報転送を防ぐ設計です。この版での実header非転送も受入で確認します。UI/両Guide/内部hopは別Consumer・別鍵です。hop鍵はConfig Store/Vault経由でrelayだけに供給し、UI/Guideへ渡しません。内部段を通常callerで直接呼ぶ負例を確認します。Pod直結の遮断をGateway ACLで保証したとはしません。

A2AはUI Consumerだけを許可します。両Guideは参照制限済みの混在Context Meshへ接続し、LLM用鍵とMCP用認証を分けます。管理PAT/KongAI/LakeraキーをAgent Podやブラウザへ渡しません。生成MCPコードは変更しません。

## 具体的な変更対象

[宣言template](preview/e2e-live-runtime.yaml.template)は**21 CREATE、Agent 2 UPDATE、DELETE 0**のsaved planが成立しました。[安全なplan要約](preview/runtime-plan-summary.json)には資源種別とrefだけを残します。Policy type/configのCP受理・DPでの効果はapply前のplanだけでは実証できません。

| Konnectの追加資源 | 件数 | 用途 |
|---|---:|---|
| Model | 3 | 固定入口、Lakera段、Provider/出力Sanitizer段 |
| Policy | 3 | 入力/出力Sanitizer各1、Lakera1。global=false |
| Auth Strategy | 1 | header限定key-auth、上流へcaller鍵を隠す |
| Consumer / Credential | 各4 | UI、Insurance Guide、Weather Guide、内部hop |
| Consumer Group | 3 | 通常caller、UIだけ、内部hopだけ |
| Provider | 1 | 既存DPのloopback relay |
| Config Store secret | 2 | 新hop鍵、Lakeraキー。既存Storeを再利用 |

既存Agent 2件の同一IDへnamespace/tool/versionの管理metadataを追加し、その他の項目が不変であることをreadbackしました。[Agent変更template](preview/e2e-live-agents.yaml.template)を含む全planが成立し、UPDATEはUIだけに許可する認証/ACL、表示名、phaseです。Agent URL・routeの変更、削除/再作成、他Gatewayの取り込みはありません。plan SHA-256は`0ab831365d3f41a3fcd4a08153cbccd9f55d1893e96b6c3a78f673d96ccff319`です。applyは未実施です。

| Kubernetes・sourceの変更案 | 数量・影響 |
|---|---|
| PII処理サーバー | 専用Deployment/ClusterIP Service/NLP設定ConfigMapの3 CREATE |
| runtime Secret | UI用1件を`demo`、Guide用各1件を専用namespaceへ、計3 CREATE |
| Guide Deployment | 既存2件を更新。ghcr manifest digest、`AGENT_MODE=live`、固定Model/MCP、Secret参照 |
| Chat UI Deployment | 既存1件を更新。ghcr digest、`LLM_PROVIDER=openai-compatible`、`CHAT_EXECUTION_MODE=a2a`、固定Model、Secret参照 |
| UI/Guide source | Node SDK/exporterの明示bootstrap、allowlist属性、予算counter、委譲回数制限、予算終了時の送信拒否 |
| 観測 | 保護済みemitterとtrace contextを既存Alloyへ接続。raw stdout/tailへの本文追加はしない |

Kubernetesは予定6 CREATE/3 Deployment UPDATEです。local image buildは完了し、ghcr push、Secret実値、最終manifest、server dry-runは未完了です。UI Service/Routeと`http://localhost/chat-ui`は維持します。通常UIの切替は最後に行います。

PII処理サーバーは公式`kong/ai-pii-service:v0.3.1-ja`のindex digest `sha256:09dcc6aecd13d6e9c2314d1a9316307141c8dd109c4c0ed38328ced3c3920fe5`を固定する案です。linux/arm64があり、圧縮imageは約1.45GBです。worker1、CPU request250m/limit1、memory request1Gi/limit2Giを初期値にし、同梱日本語NLPを使います。起動時の自動モデルdownloadは許可しません。固定imageの内部Flask test clientでhealthと採用profileの6ケースが成功しました。UID10001・read-only・network none、最大RSS約1009MiBでした。Kubernetes上のhealthやGatewayのRPC経路の実証は残ります。

## 採用したデモPII profileと検証範囲

入力/出力Sanitizerは[デモprofile](../../../config/guardrails/pii-demo-profile.json)に合わせ、`email`・`phone`・`custom`を選びます。score 1のメール正規表現と`E2E_DEMO_SECRET_`専用markerを使い、recover=false・stop_on_error=trueを維持します。合成メール/電話/markerの除去と、都市名/数値/Code Mode JSONの保持を6ケースで確認しました。氏名・住所・任意のcredentialを含む全PII検出は保証しません。

[実測とsource検証](../evidence/p4-2026-12-04/activation-preparation-20261206.json)はサービス内部とlocalhost fixtureの結果です。S0のGateway 3段16ケース、実Lakera、通常UI、常設exporter/Tempoの受入は残っています。固定Node 22のlocal imageをbuildしましたが、ghcr配布digestやKubernetes配備済みとは扱いません。offline buildはnpm依存取得段で失敗し、通常のcache利用buildが成功しました。

## 段階と検証件数

各段階の合格後だけ次へ進みます。S1の件数は入口POST、S2/S3は業務操作数で、裏側のLLM呼出しも別に数えます。

| 段階 | 操作・受入 | Gemini上限 | Lakera上限 |
|---|---|---:|---:|
| S0 | 16ケース。固定応答で3段順序、入力/出力PII、構造化tool、正常/拒否/timeout、body上限、内部段迂回、header/鍵/ログ非露出、予算拒否を確認 | 0 | 0、模擬guardだけ |
| S1 | Gatewayへ9 POST。通常1、合成PII1、toy tool往復2、入力injection1、鍵なし/誤鍵各1、内部2段への通常caller各1。実Sanitizer/Lakeraも確認 | 4 | 9 |
| S2 | Guideへ4タスク。Weather1都市/Top5、Insurance集計/非永続試算。独立goldenとMCP実行を照合。最大6step/タスク | 24 | 48 |
| S3 | UIで4会話。Weather、Insurance、両Guideへの委譲、取消し。最大4 UI step＋各Guide最大6step | 64 | 128 |
| 修正後の予備 | 特定caseを明示して最大4モデル要求まで。S1/予備共通8の残数以内。自動retryなし | 4 | 8 |
| 合計 | 各段階の割当を別段階へ無断移さない | **96** | **193、承認枠200以内** |

S1のinjection拒否はモデル到達0が期待値です。実Lakeraが許可した場合は未達として停止し、発生した1モデル要求も予算へ計上します。失敗時にも上限が守られるよう送信前counterを使います。S1は予備を含む最大8モデル要求を予約します。

S3は各roleへの委譲を1会話あたり1回、計2回までに制限します。現在の4stepだけでは複数tool/再委譲を抑えられないため、source側で制限を追加します。UI16、Insurance36、Weather36、S1/予備8の割当で合計96です。各プロセスのcounter、run台帳、Pod UIDを固定し、Pod再起動/担当process消失で試験を停止します。counterを黙ってリセットしません。並列実行は1です。

取消しは外部処理の停止・課金回避を保証しません。送信済み要求は使用済みに数え、in-flight要求分も予算予約します。業務APIはGETと非永続試算のみを許可し、Weather Top5で必要な反復回数/timeoutを実runner設定と照合します。制限不足を生成コードの手編集で回避しません。

## 費用枠と停止条件

提案は**KongAI Gemini US$10まで、Lakera最大200要求を既存契約枠内**です。新規契約・有償枠拡張は含めません。Geminiは96要求が平均入力8000/出力1000tokensなら設定単価換算US$0.936です。これは仮定による見積で、実測や請求額ではありません。cache割引を見込みません。

usage/実target/単価を要求ごとに記録し、未取得usageも要求数から除外しません。64KiB bodyと2048出力tokens、retry0に加え、未完了要求の保守的な予算予約を持ちます。価格・target・入力上限の変化、usage不明、401/429/5xx、classifier不通、検出失敗、元PII/鍵の露出で新しい送信を停止します。設定単価換算の停止枠はKongAI側の請求hard capではなく、実請求照合は別に行います。

本人指定のローカル供給元にキーとProject IDの非空literal設定を確認しました。値は出力せず、宣言では`E2E_RUNTIME_LAKERA_KEY`と`E2E_RUNTIME_LAKERA_PROJECT_ID`へ供給します。Project IDをPolicyへ明示し、subscription既定Projectへの暗黙fallbackを避けます。Project管理APIの読取1回は401で、Guard APIキーの無効とは断定できません。残quota/単価と200要求の既存枠内利用は未確認のため、S1の実Guard送信は保留です。実額が未確認なので、Lakeraを含む合計費用をUS$10と断定しません。秘密値をChatへ求めません。

現行のrelay2段は明示価格fieldを省略しています。初期案の価格0はpreview検証後に削除しており、省略を実効費用0とは扱いません。Gateway費用の受入ではProvider eventとの重複排除を実測し、同じusageが3イベントに現れても3回分へ加算しないことを確認します。Provider段のConsumerは内部hopとなるため、UI/Guideへの帰属は入口Consumerとtrace/runを結び付けて照合します。KonnectのConsumer別表示だけでrole別費用を保証しません。

## 影響と切戻し

専用DPのlocal hopが2回増え、実Sanitizer/Lakeraの待ち時間も加わります。64KiB制限やPII処理がtool schema/業務数値/都市名を壊す場合は不合格です。合成fixtureの検出成功を全PIIの網羅保証へ広げません。A2A/MCP/API本文をLLM Policyが直接保護するとはせず、集計・認証・保護済みログを各境界で確認します。

12/6のnodeは4CPU/約9.7GiB、memory requests2494Mi/limits9850Mi、Ready/MemoryPressure=falseでした。Metrics APIはなく実使用量は未取得です。PII処理サーバー追加後は予約3518Mi、上限合計11898Miで約120%になります。並列1で実使用/OOMを確認し、不足時は停止して構成/容量の判断へ戻します。VM拡張や既存workloadの縮小は含めません。

切戻しは通常UIを保存した旧image/envへ戻し、Guide2件をprotocol canaryへ戻します。新Modelを無効化し、生成したcaller鍵の利用を停止します。Agentの旧access/表示設定は保存差分から戻し、今回の作成IDだけを必要な順で撤去します。既存CP、Store/Vault/Provider、KongAI2secret、共有Gateway、Operator/CRD、業務API、旧MCP、Loki/Grafanaは撤去しません。adopt済みmetadataを自動削除するとはしません。

## 適用前に残る確認

1. 完了: 同一Agent 2件の管理metadataと全saved planを照合しました。実access変更は未適用です。
2. Lakeraの供給元と既存枠、公式PII serviceの固定版互換、generated runnerの反復制限を確認する。
3. sourceとローカル検証は完了: Guide 27／UI 12／予算・委譲9契約、UI型検査が成功しました。起動時disarmed、Pod/processに固定したgrant、usage不明/HTTP失敗時停止、各role 1回の直列委譲を実装しました。Podへのgrant供給、段階横断の台帳、全hopの実証は残ります。
4. UI/Guideのghcr digestとPII manifestを固定し、最終Kubernetes server dry-run/差分/切戻しを揃える。
5. plan hashと具体差分の合意後にのみ適用・実送信する。今回の提案を稼働変更の受入済みとはしない。

## 根拠と読む順

[現行P4](README.md)、[runtime契約](model-runtime.md)、[Canary](provider-probe.md)、[P3](../p3/README.md)、[安全なplan要約](preview/runtime-plan-summary.json)を参照します。原plan、adopt dry-run、非秘密live bindingは管理Projectに保存します。公開repoへ管理IDや実credentialを複写しません。

一次資料は[AI PII Sanitizer](https://developer.konghq.com/plugins/ai-sanitizer/)と[固定PII image](https://hub.docker.com/r/kong/ai-pii-service/tags?name=v0.3.1-ja)、使用CLI1.30.0のhelp/schemaです。公開Plugin資料の3.x表記とAI Gateway2.3.3を混同せず、今回版の実動作はS0/S1で確認します。既存21 CREATEのplan成功はCP/DPのPolicy実行成功ではありません。
