# 専用AI Gatewayの管理面とdata planeを準備する

> English: [ai-gateway.en.md](ai-gateway.en.md)

共有Gatewayの設定を変えずに、Agent MCP E2E専用のAI Gateway2.3.3を同じMinikubeへ追加する手順です。2026-12-04に本人が専用5資源を承認し、管理面・証明書・Secret・Deployment・Serviceを作成しました。Pod Ready、Konnect Node2.3.3/Fully Compatible、内部GETの期待404、再plan差分0を確認済みです。モデル/Agent等の通信はまだ設定していません。実LLM/Lakeraの利用はこのpacketに含めません。

## 記録した結果

- saved planのhashと鍵/証明書対応を照合し、Konnect2件・Kubernetes3件だけを配備。共有Gatewayとnamespace自体を変更していない。
- rollout成功、CPのminimum-runtime2.3、Node2.3.3/Fully Compatible。ProxyはClusterIP8000、外部IPなし。既存UI Podから未設定RouteへのGETは404。
- 同じ入力で再planし、CREATE/UPDATE/DELETE全0。実LLM/Lakera呼出し0。
- saved-plan実行時には`--require-namespace`を併用できないため、plan生成時のnamespace強制と実行前のscope/hash確認を使う。初回の引数検証停止後、未作成をGET確認してから同じplanを適用した。

## 対象と所有

| 対象 | 数・配置 | writer |
|---|---|---|
| AI Gateway管理面 | `agent-mcp-e2e-demo`を1件 | `config/konnect/e2e-ai-gateway.yaml`、kongctl namespaceは同名 |
| DP接続証明書 | 新規public certificateを1件、上記管理面へ登録 | privateな生成manifestとsaved planをkongctlが適用 |
| TLS Secret | `e2e-ai-gateway-mtls`を1件、専用namespace内 | repoの配備手順。private keyはここへ供給し、Gitへ置かない |
| data plane | Deployment/Service各1、`agent-mcp-e2e-demo` | `deploy/ai-gateway/e2e-ai-gateway.yaml.template`をrepoで管理 |

namespaceは既存OTel Operatorも使用しているため、このpacketで作成・削除しません。既存の共有AI GatewayやContext MeshのCP/Sourceをadopt/更新/削除しません。確認したKonnect planはCREATE2件、UPDATE/DELETE0件です。

## 接続契約

- imageはAI Gateway2.3.3のindex digestへ固定。arm64/amd64を公開し、imageのUID/GID1001を確認済み。
- Konnect設定/telemetryは、作成した専用Gatewayが返すHTTPS endpointへmTLSで接続する。管理用PATはPodへ渡さない。
- private keyは専用TLS Secretだけへ供給し、公開証明書だけをKonnectへ登録する。生成物/planはGit外の0700 directory/0600 fileで保持する。
- Proxyはクラスタ内HTTP8000のClusterIP。新しいLoadBalancerやhost portを追加しない。admin listenerは無効、status8100をServiceへ公開しない。
- 最初はモデル・Agent・Providerを持たない管理面への接続確認だけを行う。LLM/guard/本文ログ/traceの受入は別段階。
- 新しい有償契約や課金枠の拡大をこの手順で開始しない。既存契約範囲と新Gatewayのhybrid/minimum-runtimeを確認し、採用imageと合わなければPod作成前に停止する。

## Previewを作る

既存のKonnect管理認証、Python3.14、OpenSSL、kongctl1.13.0を使います。privateな0700 directoryをGit外に作り、umask077で新しいRSA2048の公開証明書/private keyを生成します。証明書のCNは`agent-mcp-e2e-demo`、有効期間は365日です。既存の共有Gatewayの鍵をコピーしません。

```bash
python3 scripts/e2e_p2_gateway_plan.py   --certificate /PRIVATE_DIRECTORY/tls.crt   --output-dir /private/tmp/NEW_PLAN_DIRECTORY
```

helperはprivate keyを拒否し、専用GatewayとDP certificate以外の変更、UPDATE/DELETE、別namespace、別Gatewayを拒否します。公開証明書を含む派生manifestとplanは指定private directoryにだけ保存し、APIへの書込はしません。planの公開証明書fingerprintと、保管したprivate keyの対応を実適用前に確認します。

```bash
python3 -m unittest discover -s tests/e2e/p2 -p 'test_*.py'
```

scope/secret/endpoint誤接続の10 testsを確認しています。Kubernetes templateはplaceholder hostでserver dry-runに成功しました。この確認は実CP接続やPod起動の成功ではありません。

## 確認後に適用する

会話で対象planと接続証明書/専用namespaceのSecret/Deployment/Service作成を確認してから、担当者が次を行います。

1. saved planのhashとCREATE2件のscopeを再照合して適用する。CP/証明書の実IDと管理namespaceを読み戻し、同じplanで残差分を確認する。
2. 専用GatewayのmetadataをprivateなJSONへ取得する。shared Gatewayを指定せず、hybridとminimum-runtimeを確認する。
3. 以下のrendererで、専用Gateway自身のendpointだけを使ってDeployment/Serviceを生成する。別owner/Gateway、HTTPや認証情報付きendpoint、別domainを拒否する。

```bash
python3 scripts/e2e_p2_gateway_render.py   --gateway-json /PRIVATE_DIRECTORY/gateway.json   --output /PRIVATE_DIRECTORY/deployment.yaml
```

4. namespaceと同名資源の所有を確認し、専用TLS Secretを作成する。private keyをstdout/Git/planへ出さない。実endpointのmanifestをserver dry-runしてから同じmanifestを適用する。
5. rollout/readiness、Konnect Nodeのversion/接続状態、Service経由の未設定Route404を確認する。これはモデル推論ではない。

## 停止と撤去の境界

Deploymentの停止、Pod/Service/Secretの削除、KonnectのCP/証明書撤去は分けます。namespace全体や共有Gatewayを削除しません。失敗時は作成結果を読み戻し、重複createや無条件retryを行わず、専用資源の停止/撤去範囲を確認します。後段で設定/trafficが追加された後に、空の初期構成用の撤去手順をそのまま使いません。

[Operator更新](README.md)・[全体構成](../../ARCHITECTURE.md)・[配置契約](../../development/kubernetes-target.md)・[検証全体](../README.md)も参照してください。

## Konnect CPとライセンス

CPはKonnect、DPは同じMinikube内です。12/5のmetadata照合で両DPのKonnect mode/data_plane/Readyと明示的な静的license env/file mountの不在を確認。ライセンスはKonnectからの自動供給を使い、追加のKongLicense/静的キーを設定しません。[公式ライセンス](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license)。KongAIのモデル認証キーは[別のConfig Store/Vault設定](../p4/kongai-auth-preview.md)です。
