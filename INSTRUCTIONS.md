# 既存デモの検証手順

> English: [INSTRUCTIONS.en.md](INSTRUCTIONS.en.md)

構築後に、UI→MCP→APIの既存経路を確認します。[実演台本](docs/DEMO.md)は見せる順、[運用](docs/OPERATIONS.md)は構築と終了、[STATUS](docs/STATUS.md)は現在の受入範囲です。

## 1: APIとMCPの入口を確認する

Gatewayと `minikube tunnel` が準備済みなら、Weather healthを確認します。

```bash
curl http://localhost/mock-api/health
```

```json
{"status":"ok","cities":100,"temperatures":12000}
```

2MCPのinitialize/tool-listは[基準値取得](docs/TESTING.md#llmを呼ばず基準値を保存する)で確認できます。API直結の切り分けは[Weatherデプロイ](deploy/README.md)のport-forwardを使います。

## 2: Konnectの定義を確認する

Source/Server登録は[Operator手順](deploy/kong-operator/README.md#step-4-mcp-server-の作成konnect-ui利用者が実施)と[Insurance登録](deploy/insurance/README.md)が正本です。管理者が実施し、登録後は状態と4 meta-toolを確認します。以下の画像は過去のUI操作例です。画面項目の現況を保証するものではありません。

![MCP Server作成](assets/images/create-mcp-server.png)

![API Source](assets/images/mcp-api.png)

![Data Plane選択](assets/images/selecting-dp.png)

## 3: UIから業務クエリを実行する

`http://localhost/chat-ui`、または `http://localhost:3000/chat-ui` を開き、[台本](docs/DEMO.md)のWeather/Insurance質問をそれぞれ新しい会話で実行します。期待値・画面・APIログは[Weather](TEST_WORLD_WEATHER.md)と[Insurance](TEST_INSURANCE.md)のケースへ集約しています。

![既存Chat UIの結果例](assets/images/chat-ui-query-result.png)

## 4: 実行とデータ量を照合する

UIのTool名・出力、API呼出し、同じ時間帯の[Grafanaログ](deploy/observability/README.md)を照合します。Weatherの3月集計は固定12,000件のうち1,000件を対象にし、最終回答はTop5です。画面の概算token、LLM usage、MCP/API本文bytes、料金は別の指標です。Code Modeなしとの実token/費用比較を済ませたとは説明しません。

実LLM usageはChat UIの `chat_completed` に出力される情報を確認します。Toolごとの画面表示は文字数からの概算です。新E2Eの全hop本文・費用・親子traceの受入は[STATUS](docs/STATUS.md)で分けています。

## 5: エラーを切り分ける

[運用ガイドの切り分け](docs/OPERATIONS.md#よくある切り分け)から、入口・設定・Tool名・結果schema・sandbox制約の順に確認します。拒否、usage欠測、Toolの失敗を、成功した回答だけで上書きしません。

