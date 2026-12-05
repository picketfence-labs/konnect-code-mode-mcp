# 利用できる機能と検証状況

> English: [STATUS.en.md](STATUS.en.md)

基準日: 2026-12-03。Operator・専用AI Gateway・Alloy/TempoとP2/P3の限定回帰を2026-12-04に追加確認しました。他の版・稼働metadataは12/3の観測です。新規cloneでの全構築や閲覧時点のlive stateを保証しません。

目標配置（12/3本人指定）: 専用AI Gateway 2.3.3とInsurance/Weather Guideは同じMinikube内。自作Guideはghcr imageをdigest固定する。専用DP2は12/4に配備・接続確認済み。Guideのprotocol canaryをcache配備し、A2A両版の直接通信を確認。12/5に専用Agent2件を登録し、実AI Gateway2.3.3越しのCard・通常/逐次stream/取消し10件を確認。正式ghcr imageとLLM/MCP本結合は未完了。

2DP構成は2026-12-03に承認済みです。DP1=標準Gateway3.15、DP2=専用AI Gateway2.3.3。両DPとGuideは同じKubernetesへ配置します。[採用決定](../development/decisions/0010-two-dataplanes-kubernetes.md)と以下の実装状況を分けて確認してください。

## 試せるものと開発中のもの

| 機能 | 状態 | 確認範囲 |
|---|---|---|
| Chat UIからWeather/Insurance MCPへ直接接続 | 既存 | 過去のUI実演とケース証拠。12/3はworkload metadata確認 |
| WeatherのAPI/集計、Insurance業務クエリ | 既存 | fixture・既存ケースを保持。新E2Eでの再受入とは別 |
| 標準Gateway Weather MCP Proxy | 限定実証 | 1都市・3月の10件と平均11.09℃が直接対照と一致 |
| API＋remote MCP Sourceの混在Server | 参照制限を実適用 | 12/5 mapping5/controls6追加。API17＋remote4、禁止schema15、生成更新function0。Product health/Weather10件平均11.09℃、Guide SDK＋固定モデルの実MCP結合も成功。[P4](p4/README.md#sourceの参照制限と実mcpを確認する) |
| Sanitizer→Lakeraの方向別3段経路 | 限定実証 | 実AI Gatewayとprotocol stub。8受入case、bufferedのみ |
| 生成MCPへのSDK注入と親子span | 限定実証 | admissionとMCP/API/OTLPの2 run。生成code hash一致 |
| Insurance/Weather GuideのA2A protocol canary | 限定実証 | 直接10件とGateway越し10件。A2A0.3/1.0、逐次stream、0.3取消し。[P4結果](evidence/p4-2026-12-04/README.md) |
| UIのA2A委譲source | 固定モデルで限定実証 | 8契約/型/build、実Gatewayへの委譲2経路と進行/完了の画面表示。稼働UIには未適用 |
| GuideのLLM/MCP runtime source | 固定fixtureで限定実証 | 20契約をhost/Node22非root imageで確認。稼働canaryは未変更。[設定と限界](p4/model-runtime.md) |
| Guideの実業務/Provider、全hop本文、KongAI切替 | 未受入 | source/fixture成功と実Agent/Providerの全結合は別 |

## 確認版と採用予定版

| 要素 | 観測・実証した版 | 計画 |
|---|---|---|
| Kubernetes | Minikube v1.35.1、4 CPU、12 GiB | 既存profileを再利用 |
| 標準Gateway | 稼働image tag 3.15、P1 fixture 3.15.0.1 | MCP入口/Proxyとして維持 |
| Chat UI | image/package 0.4.0 | 既存UIを拡張 |
| Weather runtime | runner0.5.0 / FastMCP3.3.1 | 既存を保持 |
| Insurance runtime | runner0.10.0 / FastMCP3.4.11 | 既存を保持 |
| Insurance API | image v0.1.1、OpenAPI v0.1.3 | APIと仕様の版を区別 |
| Kong Operator | 2.4.0 / chart1.5.0 / ko-crds1.3.0、revision7 | 12/4 G2承認後に更新・限定回帰済み。[P2結果](p2/README.md) |
| 共有AI Gateway（現行） | local-ai-gateway / 2.3.2 | 別Worktree管理。Guide2件・Conversion Listener2件はここに登録。本体Guide未起動 |
| AI Gateway | 2.3.3/index digest固定、専用CP/DP配備済み | 12/4 Pod Ready・Node Fully Compatible、設定差分0。Guide protocol canaryは12/5に接続確認。実Model/guard結合はこれから |
| OTel Operator | 0.164.0 / chart0.130.0導入済み | 対象labelのみへ適用 |
| 観測 | 既存Loki2.6.1 / Promtail3.5.1 / Grafana10.3.3、専用Alloy1.22.0 / Tempo3.1.1 | 12/4に保護fixture13項目、実MCP/APIのSDK trace2 run、相互参照・専用Alloy再開を確認。[P3](p3/README.md) |

## 残る受入

1. 6 API参照/試算へ制限済みの混在Serverを基準に、全Insurance業務queryの受入を進める。現行の実往復はProduct healthとWeather1都市だけ。
2. 基盤更新後に旧2MCPとAPIの回帰、停止・再開・切戻しを確認する。
3. 実A2A、Chat UI対話処理と両GuideのLLM、全hop本文と親子traceを結合する。
4. 実guardの正常/拒否/障害と本文保護、費用の重複排除を確認する。
5. Agentを固定したGemini→Opus→Geminiと、利用者による台本再実行を確認する。

## 証拠の読み方

[P1結果](p1/p1-results.md)は各実測の範囲と失敗履歴を保持します。初期の「未導入」「未実証」はその記録時点の履歴です。現在の要約はこのページを先に読みます。試験用8資源は削除済み、追加OTel Operatorと登録用Proxyは保持しています。実KongAI/Lakera呼出しはP1では0件です。

公開repoには再利用可能なsource・fixture・templateを置きます。credential・具体的な管理ID・実環境receiptを含むmetadataは公開しません。証拠が公開されていない部分を、この文書だけで第三者が独立再検証できるとはしていません。

