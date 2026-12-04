# P1: Konnect Sourceと混在MCP Serverの登録入力

> English: [konnect-source-registration.en.md](konnect-source-registration.en.md)

標準GatewayのMCP ProxyとSDK canaryは実通信で確認済み。次はContext Mesh側へ2件を登録する。
UI登録は[既存デプロイ手順のStep 4](../setup/kong-operator/README.md#step-4-mcp-server-の作成konnect-ui利用者が実施)どおり本人、登録後の疎通・G1証拠はCodexが担当する。

## 登録先

| 項目 | 値 |
|---|---|
| Organization / region | `YOUR_ORGANIZATION` / US |
| 既存control plane | `YOUR_CONTROL_PLANE_NAME` |
| CP ID | `YOUR_CONTROL_PLANE_ID` |
| 操作する機能 | Context MeshのSources / MCP Servers |

既存control planeを選ぶ。P1は新しいCPや契約を作る工程ではない。

## 1: remote MCP Sourceを1件追加

| 入力 | 値 |
|---|---|
| Source名 | `agent-mcp-e2e-weather-proxy-p1` |
| Source種別 | MCP / remote MCP URLの項目 |
| 接続先URL | `http://GATEWAY_SERVICE.GATEWAY_NAMESPACE.svc.cluster.local/mcp/e2e-weather-proxy-canary` |
| 上流認証・追加header | 合成WeatherのP1検証は不要 |

これは標準Gateway3.15の通常MCP Proxy URL。AI GatewayのMCP entityをSourceとして選択する操作ではない。
URLはMCP runtimeから解決するcluster内DNSで、Macのブラウザで直接開くURLとは異なる。
Source名・種別・URLの実表示や登録エラーが今回の判定材料になる。UIに該当種別がない等の場合は、項目名/エラーをそのまま返す。

## 2: 混在MCP Serverを1件追加

| 入力 | 値 |
|---|---|
| MCP Server名 | `agent-mcp-e2e-p1-mixed` |
| Sources | 既存API Source `property-insurance-product-api` ＋ 上記remote MCP Source |
| control plane | 既存`YOUR_CONTROL_PLANE_NAME` |
| Code Mode | 既存と同じCode Mode構成。存在しないtoggleを探す必要はない |

既存Product Sourceは[固定bundle仕様](https://github.com/picketfence-labs/kong-api-bundle-insurance/blob/v0.1.3/services/product/openapi.yaml)を使う登録済みSourceで、今回編集しない。
既存のWorld Weather / `kong-insurance` MCP Serverは維持する。

登録後、検証担当へ**新MCP Server名またはID/表示URLと状態**を返す。Source登録が失敗した場合は、そのSource名とエラーを返す。
Codexが新ServerのSource混在、read-only GETの結果、旧2MCP回帰を確認し、G1の構成受入へ戻す。
登録だけでP1完了にせず、実往復を確認する。デモ用LLM/Lakeraはこの確認では呼ばない。

## すでに確認したことと保持資源

- 新Proxyと直結は、同じ1都市/3月の10件を平均11.09℃に集計した。redirect追従なしで一致。実測 (`docs/testing/evidence/e2e-p1-2026-12-02/weather-proxy-02.json`, local receipt)
- 実生成MCPのSDK admission注入と、別Product API Podまでのparent連結・OTLP到着は2runで合格。実測 (`docs/testing/evidence/e2e-p1-2026-12-02/cluster-trace-02.json`, local receipt)
- 元MCPとSDK canaryの生成app.pyはhash一致。credential値とcode本文は保存していない。hash (`docs/testing/evidence/e2e-p1-2026-12-02/generated-code-hashes.json`, local receipt)
- Source登録を待つ間は専用Proxyの4CRと追加Operatorを保持する。登録先URLを無断で撤去しない。SDK試験用Pod等の停止/保持状況は最新のcanary結果・cleanup receiptを参照する。
- 既存APIの実Tool名にはSource prefixが付く。`getTemperatures`を固定文字列で呼ばず、実discoveryから選ぶ。P1ではGETだけを手動実行し、最終版のTool書込禁止の受入は後段で行う。
