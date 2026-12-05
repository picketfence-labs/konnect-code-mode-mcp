# P4 protocol canaryの直接・Gateway越しの結果

> English: [README.en.md](README.en.md)

これはモデル応答を実証する試験ではなく、2つのGuideのA2A契約を固定する結果です。[P4手順](../../p4/README.md)へ戻れます。

| 観点 | 結果・状態 | 証拠 |
|---|---|---|
| SDK0.3/1.0互換 |9/9。Card/旧alias、buffered、working→artifact→completedのstream、固定エラー、legacy取消し | `services/guide-agent/test/a2a-contract.test.mjs`、Node22 imageで成功 |
| runtime entrypoint | mode未指定はexit1。Insurance/Weatherの2役でhealthと固定A2A canary応答成功 | `tests/e2e/p4/runtime-smoke.mjs`、[runtime要約](canary-runtime.json) |
| Kubernetes直接通信 | RoleごとのCard/両版4要求に加え、最終fixtureの通常・逐次stream・取消し10件が成功。進行先着の時刻差も確認 | [初期4件](direct-probe-01.json)・[最終10件](cluster-direct-01.json) |
| 配備とimage | 既存namespace内Deployment/ClusterIP各2、Ready/UID10001、live config ID一致、宣言diff0 | [runtime要約](canary-runtime.json)。環境固有metadataはprivate管理側 |
| 宣言の境界 |7 tests。別namespace/親Gateway/UPDATE、auth/proxy/本文logging、重複/Model混入、mutable tag/別content IDを拒否 | `tests/e2e/p4/` |
| Konnect Agent2件 | 本人承認後12/5にCREATE2成功、失敗0。2件readback、再plan変更0 | [適用要約](agent-apply-receipt.json)、[元plan要約](agent-plan-receipt.json)。完全plan/実IDはprivate保存 |
| AI Gateway2.3.3越し | 両Cardと通常/逐次stream/取消し10件成功。working4〜9ms、artifact254〜260ms | [初回失敗](gateway-probe-20261205-01.json)・[成功10件](gateway-probe-20261205-02.json) |

imageはNode22.23.5、SDK1.3.0、Express5.3.0、arm64。protocol fixtureだけの例外として、content由来tagをMinikube cacheへloadしNever pullで使います。正式Guideのghcr digest配布を実施済みとはしません。registry digestとimage config IDの混同を避けています。

実LLM/Lakera/MCP/業務API呼出し0。Gateway越しのCard取得、JSON-RPC、逐次SSE、0.3取消しは登録後の実測です。初回はCardのnameが取得できず失敗し、後続runで同じ契約10件が成功しました。初回の応答本文が保存されていないため、失敗原因を設定伝播遅延とは断定しません。Cardの全field rewriteは網羅確認していません。SDK単体と直接通信の結果はGateway実測と別に数えます。UIの旧経路、Model/Provider/auth/guard・全hop exporterは未結合です。

このdirectoryのJSONは合否・role・固定公開artifact識別です。credential、管理CP ID、環境全dumpや実dataは含めません。

## UIのA2Aモード（12/5の追加検証）

既存UIへ明示A2Aモード、Guide名と進行/完了表示、停止操作を追加しました。新client6契約＋既存2契約、型検査、production buildが成功。実Gateway越しclient4件と、隔離UI→固定モデルfixture→実Gateway→両Guide canaryの2経路が成功しました。後者のsmokeはローカルモデルfixture4要求で、実Provider/業務APIは0です。ブラウザの追加要求はこの4件と別に数えます。

初回client試験では、abort後にbuffer済みeventを処理していたため期待した中断にならず失敗。各read前後のsignal確認を追加し、同じ実Gateway4件と専用回帰testで修正を確認しました。例外の生本文/URLは固定errorへ置き換えます。[合否と制約](ui-a2a-validation-20261205.json)、[再現手順](../../p4/README.md)。

最終buildのInsurance画面でGuide名・A2A・処理中→委譲完了・最終応答を確認、console error0。固定応答の画像であり、実保険集計や実モデル応答を示しません。専用UI/モデルfixture/19000 forwardは停止し、通常localhost/chat-uiの200を再確認しました。稼働UIのモード変更や新imageの適用は未実施です。

![固定モデルfixtureと実Gateway越しのInsurance Guide canary](ui-a2a-fixture-20261205.png)

## Guideのモデル/MCP runtime source

source0.2.0の明示runtimeを追加。既存9＋新11の20契約をhostと固定Node22.23.5/UID10001/read-only root/network noneで確認しました。A2A→モデルfixture→MCP fixture→artifactと、実行中モデルのA2A取消し/session終了も成功。稼働canary、新認証、実KongAI、MCP業務APIは未変更/未実施。[設定と限界](../../p4/model-runtime.md)、[検証receipt](guide-runtime-20261205.json)。

## UIモデル上流のbuffered対応

標準middlewareで、LLM上流をbuffered JSON、UI/Guideの進行をSSEへ揃えました。streaming要求を拒否する固定モデルfixtureと実Gateway/両Guide canaryの2経路で、進行→完了→最終textが成功。モデルfixture4要求、実Provider/業務API0、Source変更0。型/build成功、一時process/19000を停止し通常UI200を確認。[receipt](ui-buffered-upstream-20261205.json)。実3段guard/Providerの受入ではありません。

## 専用Sourceの適用と実SDK roundtrip

本人承認後にmapping5/controls6 CREATEを適用しreadback。専用catalog21、禁止schema15、生成API function17/更新0、旧Insurance32/旧2MCPのmeta4、旧API100都市12000件を確認。Product health/Weather10件平均11.09℃がgolden一致。新Guide/A2A host＋固定モデルからも実MCP結果をartifactへ返し、各role3モデルfixture要求で成功。実Provider/Lakera・更新APIは0。[Source結果](source-activation-20261205.json)、[SDK結果](guide-real-source-20261205.json)、[再現手順](../../p4/README.md#sourceの参照制限と実mcpを確認する)。

## Guideのtrace伝播

sourceへOpenTelemetry API1.9.0の伝播とGuide/MCP client spanを追加。既存20＋trace4の24契約がhostと固定Node22.23.5/UID10001/read-only/network noneで成功しました。同時A2A2要求を実SDKの別親contextへ接続し、モデルheaderとMCP `_meta`の同trace/実parent、metadata/credential保持、baggage非伝播、失敗span終了を確認。質問・回答・例外本文をtraceへ記録しません。[設定と限界](../../p4/model-runtime.md#guideのtrace伝播を確認する)、[receipt](guide-trace-20261205.json)。

モデル/MCPはローカルfixture、exporterはメモリ内です。常設SDK bootstrap/Pod注入、実Context Mesh/Gateway/UIの全hop、Tempoへのexport、保護本文の受入にはしません。初回sandboxのloopback拒否、未cache base imageでの実行不能、検証用SDK移行時のconstructor不適合を、最終24成功と区別してreceiptへ保存しています。

## UIのtrace context

UIのモデル/A2A両出口へ現在のSDK contextを伝播し、metricsにも有効なIDを追加。既存8＋新3の11契約がhostと固定Node22.23.5/UID10001/read-only/network noneで成功。同時contextの分離、header/credential保持、baggage非伝播、未初期化時にIDを作らないことを確認しました。型/隔離production buildも成功。[receipt](ui-trace-context-20261205.json)、[設定と未受入](../../p4/model-runtime.md#uiからa2aとモデルへのtrace伝播)。実Provider、常設UI/SDK、全hop/Tempoの受入は別です。
