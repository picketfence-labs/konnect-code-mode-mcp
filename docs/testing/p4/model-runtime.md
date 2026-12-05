# Guideのモデル・MCP runtime

> English: [model-runtime.en.md](model-runtime.en.md)

`services/guide-agent/`0.2.0は、既存のA2A hostへ明示的なモデル・MCP実行を追加します。稼働中の2つのGuideは以前のprotocol canaryのままです。実KongAI、稼働Podへの新image適用、ghcr配布はまだ行っていません。[P4全体](README.md)へ戻れます。

## 実行モードと通信

`AGENT_MODE=canary`は引き続き`canary`/`health`だけを受け付け、モデル・MCP・業務APIを呼びません。`live`は設定済みのモデル/MCP runtimeを使うためのモード名で、接続先が実Providerかfixtureかを保証する名称ではありません。未指定・未知mode、不足設定では起動しません。

A2A hostは進行をSSEで送り、モデルへの要求はbuffered Chat Completionsで実行します。 UIのA2Aモードも標準middlewareでモデル上流をbuffered JSONに統一し、UIのSSE進行を維持します。GuideはContext Meshの4 meta-toolだけを使い、schema確認からCode Modeの`execute`へ進みます。実行なしのモデル回答、MCP tool error、空の最終回答は成功にしません。MCPの実行回数だけで正しい業務数値や全下流APIの実行を証明できるわけではなく、実データのgolden照合は後続です。

| 変数 | 契約 |
|---|---|
| `GUIDE_ROLE` | `insurance`または`weather`。別Deploymentで指定 |
| `AGENT_PUBLIC_BASE_URL` | Cardへ載せるGateway側A2A base URL。既存hostの入力 |
| `GUIDE_LLM_BASE_URL` | GatewayのOpenAI互換base URL。SDKが`/chat/completions`を付ける |
| `GUIDE_LLM_MODEL` | 固定した論理Model。Gemini/Opusの実target名をコードへ埋め込まない |
| `GUIDE_LLM_API_KEY`、`GUIDE_LLM_HEADERS_JSON` | Bearer又はheader設定をサーバー側Secretから供給。どちらかの設定が必須 |
| `GUIDE_MCP_URL` | 承認済みの参照/試算用Context Mesh endpoint、pathは`/mcp/`から始める |
| `GUIDE_MCP_HEADERS_JSON` | MCP用headerを別途供給。LLM認証を流用しない |

モデル/MCP接続先はloopback又は`.svc.cluster.local`のHTTP(S)に限定し、userinfo/query/fragmentとredirectを拒否します。管理PATを自動読込せず、ブラウザへsecretを渡しません。env例は`services/guide-agent/.env.example`。単にファイルを置いてもNodeへは読み込まれません。

## Sourceの制約と停止

接続時に4 meta-toolとcatalogを確認し、想定外の更新操作や未知operationがあればLLM呼出し前に失敗します。この名前の照合はdrift検知でありAPI認可の代替ではありません。Source/mapping側でHTTP method/pathを参照と非永続の試算に絞り、生成Toolの原文と実結果を照合する必要があります。

12/5に専用混在Serverへmappingと操作制限を適用し、6 APIの参照/試算17操作＋remote4のcatalog21件を確認。旧Insurance Serverは引き続き更新操作を含む32件のため、そのまま新runnerの接続先にしません。専用ServerではProduct health/Weather goldenと、固定モデルを使うGuide SDK/A2A→実MCPの限定結合が成功しました。全Insurance業務と実Providerは未受入です。[参照profileと検証](README.md#sourceの参照制限と実mcpを確認する)。

モデルは最大6step、各要求最大2048出力token、retry0。MCP tool retryも0。全体90秒/初期接続15秒の上限を持ち、tool出力と最終結果は各64KiB以下です。取消しはモデル/MCP要求へ伝播し、session終了は別の3秒signalを使います。下流Code Mode処理やAPIの停止まで実環境で証明したものではありません。

ログはrole/status、論理Model、実際のモデルHTTP要求数、MCP execute数、step、usage、catalogの件数/hashだけです。生の質問・結果・credential・URLを記録しません。全hop本文の保護付き保存や親子traceは別の観測実装であり、ここでは完成していません。

## Guideのtrace伝播を確認する

GuideのsourceはOpenTelemetry API1.9.0を使い、受け取ったW3C trace contextから`guide.task`と実際の`mcp.call` spanを作ります。モデル要求にはHTTP header、MCPの`tools/call`にはheaderと`params._meta.traceparent`で親contextを渡します。固定版MCP SDK2.0.44の公開`callTool`に任意の`_meta`引数がないため、HTTP transportで既存のprotocol metadataを保持して追加します。Toolの業務引数は変更しません。

traceparent・tracestate・baggage・run IDを認証header設定へ固定することは拒否します。baggageとtracestateは転送せず、有効な32桁hexのrun IDだけを引き継ぎます。Guide metricsに有効なtrace/span/run IDを追加し、spanには操作名とrun IDだけを記録します。質問、回答、credential、例外本文はspanへ記録しません。

このsourceはSDK/exporterを起動しません。runtimeでSDKとcontext managerを初期化する必要があり、未初期化時はAPIのno-opです。常設Podの注入/起動・OTLP export、UI/Gatewayを含む全hop、保護した本文保存は未受入です。

既存20件に4件を追加した24契約が、host Node23.6.1と固定Node22.23.5/UID10001/read-only/network noneで成功しました。メモリ内SDK2.12.0で、同時A2A2要求のtrace分離、実SDKの親span、モデルheader/MCP `_meta`、既存metadata/credential保持、baggage除去、固定失敗statusとspan終了を確認します。モデル/MCPは合成fixtureです。[結果と制約](../evidence/p4-2026-12-04/guide-trace-20261205.json)。

検証用SDK/context manager/propagatorはdev依存です。production imageは既存Dockerfileの`--omit=dev`を維持し、API以外のSDK実体を含めません。

## UIからA2Aとモデルへのtrace伝播

UIのサーバー側は、SDKが用意した現在のspanからA2A/モデル要求のheaderを作ります。両経路へ同じtrace contextとtrace ID由来のrun IDを渡し、baggage/tracestateや認証設定内の古いtrace値を転送しません。A2Aの停止要求も最初のheaderを使い、同じ要求へ対応づけます。UI完了/失敗metricsにも有効なtrace/span/run IDを含めます。

API/SDK未初期化時にIDを新規生成しません。Next.js/NodeのSDK bootstrap/exporterと、実Gateway/Guide/Context Mesh/API/Tempoまでの連結は後続です。接続先、論理Model、画面とSSEの契約は維持します。

既存UI8＋新3の11契約がhost Node23.6.1と固定Node22.23.5/UID10001/read-only/network noneで成功。同時2contextからの実HTTPモデル/A2A fixtureで分離とcredential保持を確認し、型検査とproduction buildも成功しました。buildは追跡済みUIファイルと固定lockだけを一時領域へコピーし、実環境の`.env.local`を含めていません。[結果と制約](../evidence/p4-2026-12-04/ui-trace-context-20261205.json)。

## 固定fixtureでの検証

`services/guide-agent/`の固定lockを使います。AI SDK7.0.92、MCP2.0.44、OpenAI-compatible3.0.44、A2A SDK1.3.0、Express5.3.0です。

```bash
npm ci --ignore-scripts --omit=optional --no-audit --no-fund
```

```bash
npm test
```

既存A2A9契約と新runtime11契約の計20件が成功。両役割のschema→execute→回答、A2A hostとの結合、実行中モデルのA2A取消し、認証の分離、危険catalog/追加meta-tool、503再送0、MCP error/空回答/実行なし回答の拒否とsession終了を確認しました。

同じ20件を固定Node22.23.5 imageのUID10001/read-only root/network noneでも実行し成功。モデルもMCPもローカルの合成fixtureで、実KongAI/Lakera/業務APIは0件です。既存entrypointの未指定mode拒否と2役canaryも成功しました。[合否と限界](../evidence/p4-2026-12-04/guide-runtime-20261205.json)。

Guide modeの切替、モデル/認証/guard設定、MCPの制限適用は、実差分のpreview確認後に行います。ローカルimage config IDをghcrのmanifest digestに流用しません。
