# 構築・設定・停止と再開

> English: [OPERATIONS.en.md](OPERATIONS.en.md)

repoルートを作業場所にします。以下の例は既存デモを対象にします。E2E本構成の一括起動commandはまだありません。別のclusterや既存共有資源へ適用する前に、対象と管理担当を確認してください。

承認済みのE2EはDP1/DP2を同じMinikubeへ置きます。DP1はOperator、DP2のruntimeはrepo manifest、AI entity/Modelはkongctlが管理します。適用前に[2DPの配置・writer契約](../development/kubernetes-target.md)を確認し、既存手順の再現を専用DP2の配置と混同しないでください。

## 必要な環境と読む順

Docker、Minikube、kubectl、Helm、Konnect利用権限、Gateway実行に必要なlicense/認証を用意します。MacでUIを開発起動する場合はNode.js 22とnpmも使います。モデルのendpoint・論理Model・認証方式は環境管理者が供給します。秘密値はrepoへ保存しません。

| 順 | 手順の正本 | 担当と完了確認 |
|---|---|---|
| 1 | [Kong Operator / Konnect接続](setup/kong-operator/README.md) | cluster管理者。対象DPがReady。既存固定版の再現手順であり更新完了の表明ではない |
| 2 | [Weather API](setup/local-runtime/README.md) | API管理者。healthが100都市/12,000件 |
| 3 | [Insurance](setup/insurance/README.md) | 必要な場合のみ6 APIと固定OpenAPIを準備 |
| 4 | 上記Operator手順のKonnect UI登録 | 管理者がSource/Serverを登録し状態・Toolを確認 |
| 5 | 下記ローカルUI、または[既存UIデプロイ](setup/local-runtime/README.md#chat-uinextjs--vercel-ai-sdk--mcp-client) | UI管理者。2MCP設定とモデル接続を確認 |
| 6 | [既存ログ基盤](setup/observability/README.md) | 既存経路の再現。新Alloy/Tempo導入とは別 |
| 7 | [検証手順](INSTRUCTIONS.md) | health/MCP→Weather/Insurance→ログを照合 |

## 対象clusterと入口を確認する

```bash
kubectl config current-context
```

```bash
kubectl --context minikube get pods -n demo
```

```bash
kubectl --context minikube get pods -n default
```

以後のcluster操作も確認したcontextを明示します。Mac側は `minikube tunnel` でGateway入口へ到達し、Pod側はService DNSを使います。tunnelの対話認証は利用者が担当します。

| 接続元 | 接続先 | 用途 |
|---|---|---|
| ブラウザ | `http://localhost/chat-ui` | cluster内UI |
| ブラウザ | `http://localhost:3000/chat-ui` | Macの開発UI |
| Mac | `http://localhost/mcp/world-monthly-temperature`、`/mcp/kong-insurance` | Gateway経由のMCP |
| Pod | `http://GATEWAY_SERVICE.default.svc.cluster.local/mcp/SERVER_NAME` | cluster内MCP |
| Mac | `http://localhost:8088/health` | port-forward時のWeather API直結 |

## 通常入口が再び開かない場合

PodがReadyでも、Macの80/443転送が止まると`http://localhost/chat-ui`は接続拒否になります。12/5にはMinikube1.38.1がAPI一覧のTLS timeout後にSSH転送を停止・再作成し、再びsudo待ちへ戻る状態を確認しました。HTTP/1.1診断設定でも再発し、恒久対策とはしていません。

既存Gateway Serviceへの一時port-forwardなら`http://127.0.0.1:18080/chat-ui`で同じUIを確認できます。通常入口の代替として運用者が用意する固定SSH転送は、現在のMinikube SSH port・公開host key・Gateway ClusterIPを照合し、127.0.0.1の80/443だけを転送します。TLS/host-key検証やOSのprivileged-port保護は緩和しません。既存Tunnelとの二重待受を避け、必要なsudo認証は本人がterminalで完了します。

12/5に本人が固定転送のsudo認証を完了し、通常URLのHTML・API health・Grafana healthとブラウザ表示を確認しました。一時18080は停止し、その後も通常入口はHTTP200でした。再起動後の自動復旧や長時間安定性は未確認です。profile再作成やService変更で接続先が変わった場合は転送設定を再照合します。

## MacでChat UIを起動する

cluster側のAPI/MCPとtunnelを先に用意します。`chat-ui/` で次を実行し、`.env.local`へ管理者が供給した設定を反映します。既存ファイルは上書きしません。

```bash
(umask 077; cp -n .env.example .env.local)
```

```bash
npm ci
```

```bash
npm run dev
```

`http://localhost:3000/chat-ui` を開き、Weather/Insuranceの質問を新しい会話で試します。パッケージとlockを正本にし、運用ガイドで依存の版を別管理しません。

## UIの設定契約

| 変数 | consumerと意味 |
|---|---|
| `CHAT_EXECUTION_MODE` | 既定`direct-mcp`。`a2a`は明示委譲モード。固定P4/P5では専用runとして実配備・検証済み。再開には新runとgrantが必要。[P4](p4/README.md) |
| `A2A_GATEWAY_BASE_URL`、`A2A_HEADERS_JSON` | UIサーバー→専用GatewayのA2A接続先とSecret由来header。browserへ公開しない |
| `MCP_WEATHER_URL`、`MCP_INSURANCE_URL` | サーバー側MCP client。Mac起動とPodでURLを切り替える |
| `MCP_SERVER_URL` | Weather URLの旧alias。新しい設定は個別名を使う |
| `LLM_PROVIDER` | サーバー側。`openai-compatible` または既存 `google` adapter |
| `OPENAI_COMPATIBLE_BASE_URL`、`OPENAI_COMPATIBLE_MODEL` | Chat Completionsのbase URLと論理Model。SDKが `/chat/completions` を付ける |
| `OPENAI_COMPATIBLE_API_KEY` | Bearer認証を使う場合の秘密 |
| `OPENAI_COMPATIBLE_HEADERS_JSON` | 独自header認証/ルーティング。文字列値のJSON object |
| `OPENAI_COMPATIBLE_INCLUDE_USAGE` | 上流がusage付きstreamを受ける時だけ `true` |
| `GEMINI_API_KEY`、`GEMINI_MODEL` | 既存Google直結adapter用。新E2EのKongAI供給とは別 |

これらはサーバーのruntime設定で、ブラウザ公開変数ではありません。Pod起動はDeploymentのenvとSecret参照を使います。`.env.local`がPodへ自動転送されることはありません。Next.jsの `/chat-ui` basePathはbuild-time設定です。

## 停止・再開・reset・撤去を分ける

| 操作 | 何が起きるか |
|---|---|
| Macの `npm run dev` をCtrl-C | 開発UIだけ停止。clusterは残る |
| port-forward / tunnelをCtrl-C | Macからの該当到達経路が閉じる。Podは残る |
| 新しい会話を開始 | 会話stateを分ける。API seedやGateway設定は変わらない |
| Insuranceの対象APIを再起動 | メモリ上の変更がseedへ戻る。対象とownerを確認して実施 |
| profile/Deploymentの停止・再開 | 共有workloadへ影響するためcluster ownerが実施 |
| Source/Server・CRD・Secret・PVCの削除 | stopとは別の撤去。共有資源を含むため各ownerが対象を識別する |

再開時は同じprofile/contextと既存資源を確認し、tunnel/port-forward/UIを必要分だけ再起動して[検証手順](INSTRUCTIONS.md)を通します。既存環境へ初期構築commandを一括で再適用しません。新E2E用の停止・切戻し手順は実装受入時に追加します。

## E2E検証runの停止と再開

固定P4/P5では、UI・Insurance・Weatherの3runtimeへrunに束縛したgrantを渡します。稼働Podを残しても、検証runの終了とgrant撤去を先に確認します。実環境の承認・pin・復元情報を持つoperator packetは公開repoへ含めていません。利用者の再実行には、このpacketの受渡しと最終通し確認が必要です。

1. 新規送信を停止し、実行中要求の結果または未知予約を会計へ残す。
2. 3runtimeをrevokeし、各processのdescriptor・stopped状態・grant不存在を再読取する。
3. 専用ModelのGemini targetsと専用Policyの元設定を復元し、他fieldの保持・serving同期を確認する。
4. 当該runのforwardとbrowser計測だけを終了し、port閉鎖と共有資源保持を確認する。
5. 再開には新run・現在のimage/env/Pod identity・target/単価・新grantを束縛する。消費済みrun・台帳・未知予約をresetしない。
6. 会話resetは新しい会話の開始、API seedのresetは対象APIの操作として区別する。

12/14の再確認では通常localhost入口が接続できず、既存Gatewayへの一時forwardでmetadata・Weather health・旧2MCPの5確認とUI HTTP200が成功しました。一時forwardは停止済みです。その後、旧Weather/Insurance MCPの実executeで固定goldenとの一致も確認しました。モデル送信・資源変更0、当該forwardも停止・port閉鎖済みです。最終UI/Guide版の停止→新run再開は未確認です。

## よくある切り分け

MCP接続失敗は、MacとPodのURL取り違え、tunnel、Gateway Route、Server状態の順に確認します。`search`が0件なら英語のTool名/descriptionを使い、必要なら `list_tools` へ戻ります。JSON結果はWeatherの `results` とInsuranceの `items` を区別します。runtimeごとのsandbox制約は[ローカル検証のトラブルシュート](code-mode/CODE_MODE_LOCAL_TEST.md#7-トラブルシュート)と[Insuranceの注意事項](setup/insurance/README.md#注意事項)を参照します。

