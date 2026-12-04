# 0009. Agent MCP End-to-Endの限定canary構成

- **日付**: 2026-12-02
- **状態**: Accepted for bounded P1 canary。G1の技術受入は別途。

2026-12-03名称の明確化: 対話・委譲はChat UIサーバー側、業務委譲先はInsurance GuideとWeather Guide。旧A/Bは役割の集約表現で、Agent登録名ではない。構成と受入の現行説明は[対応表](../../ARCHITECTURE.md#役割とkonnect登録名の対応)を参照。必要なUI改変・Agent追加は本人の訂正で許容された。

## コンテキスト

UI AgentからのA2A委譲、Context MeshのAPI/MCP Source混在、PIIをLakeraより先に保護すること、E2E trace、KongAIモデル切替を追加する。
既存Weather/Insuranceと未commitの他writer差分を保持し、同repoの`feat/agent-mcp-e2e-demo`で進める。

## 検討した選択肢

1. 標準Gateway3.15 MCP Proxy＋3段native guard＋label限定OpenTelemetry Operator。Context Meshと全trace目標を維持し、生成app.pyを変更しない。共有CRD/RBAC/webhookが追加される。
2. 追加Operatorを避け、repo管理runner/Deployment方式を比較する。独自image/起動bootstrap・生成code取得・既存Operatorとのwriter分離を追加設計する必要がある。
3. 部分trace＋run ID相関へ縮小する。追加Operatorは避けられるが、E2E保証範囲を変更する本人判断になる。

## 決定と本人合意

本人はP1実測と18-object previewを提示した質問に「推奨構成を採用し、限定canaryへ進める」と明示回答し、選択肢1を採用した。
同じ回答が2件届いたが、同一の1合意として記録する。

- WeatherはAI Gateway MCP entityではなく、標準Gateway3.15の通常MCP Proxyをremote Source候補にする。正式対応の境界とSource実登録は実証で閉じる。
- AI Gateway2.3.3の入力Sanitizer・Lakera・出力Sanitizerを3論理段に分ける。Agent入口と論理Modelを固定し、KongAI切替はprovider接続段へ限定する。最初はbuffered応答。
- OpenTelemetry Operator0.164.0/chart0.130.0を採用。Pod mutationはdefault/agent-mcp-e2e-demo内かつProject labelを持つPodだけを対象にする。生成codeと既存runnerを直接変更しない。
- 専用の新canary Podで注入を確認し、旧MCP Serviceのselectorへ混入させない。既存PAT等はSecret参照を再利用し、値をログ・Gitへ複写しない。
- Konnect UIの実操作は本人が担当する。API writer変更の許可には読み替えない。

## 判断基準と一次証拠

`docs/testing/evidence/e2e-p1-2026-12-01/`のsummary、sources-gateway315-01、gateway-probe-06、trace2件、otel-injection-previewを参照する。
2.3.3のaccess orderingはINPUTだけを変え、OUTPUTはLakera先行のままだった。3段経路は入力/出力PII、拒否、各方向のguard障害を含む8受入caseに合格した。
API＋remote MCPのruntime混在はGateway3.15経由で直接接続と一致し、FastMCP3.3.1/3.4.11のMCP→HTTP API親子traceは各2runで連結した。

`docs/testing/evidence/e2e-p1-2026-12-02/injected-runner-01.json`では公式musl payload0.66b2-6/SDK1.45.2を未変更runner0.5.0/0.10.0へ供給し、SDK先行起動・requests計装・native親子spanを確認した。
これはDocker startup模擬で、Kubernetes admission/OTLPのPASSとは別。

## 影響と停止境界

- 3local hopにより2hopの遅延とusage/cost重複対策が増える。実provider呼出しは1回にし、wrapper段とprovider段の価格/帰属を分離して後段で受入する。
- 追加OperatorはCRD4・ClusterRole2・ClusterRoleBinding1・mutation/validation各1などを伴う。render18 objectsにはtest Pod2を含む。NamespaceとInstrumentation CRは別途必要。
- 元Minikube v1.35.1/4CPU/12GiBを再利用する。復旧前current-contextは未設定。native startが追加したcurrent-context値だけを戻し、操作には常に`--context minikube`を明示する。
- Kong Operator2.4.0の更新や共有CP全体の変更はP2/G2の別差分。P1限定canaryの合意で一括適用しない。
- 戻す時は新canaryの注入設定と対象Podを処理し、追加Operatorを停止/削除する。CRDは残るCRと所有を確認するまで削除しない。

## G1へ残る受入

Source実登録/1 Tool往復と、生成MCPのSDK admission注入を確認してからG1を閉じる。
実classifier、保護したsink、Agent/A2A/LLM、真の逐次SSE、model切替とcost受入は後段で実測する。
P1全体4hの上限を維持し、未成立を抱えたまま#219/P2へ進めない。
