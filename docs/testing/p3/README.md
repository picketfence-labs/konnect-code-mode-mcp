# 本文ログとtraceをAlloy・Loki・Tempoで確認する

> English: [README.en.md](README.en.md)

2026-12-04に専用Alloy 1.22.0とTempo 3.1.1をMinikubeへ配備しました。保護した合成ログの保存、Grafanaのログとtraceの相互参照、実生成MCPから隔離Product APIへのSDK traceを確認済みです。UI・A2A・LLM・両Gatewayを含む常設の全hop接続は後続です。

## 配置とwriter

| 対象 | 配置・入力 | writer・確認範囲 |
|---|---|---|
| Alloy | `agent-mcp-e2e-demo`、ClusterIPのOTLP HTTP4318/gRPC4317 | `config/observability/e2e.alloy`とrenderer。receiver方式で、Podログの一括tailやKubernetes API権限を追加しない |
| Tempo | 同namespace、単体モード、内部query3200/OTLP4318 | `e2e-tempo.yaml`とrenderer。Kafka・追加Operatorなし |
| Loki | 既存`observability`のLoki2.6.1 | 既存Helm writerを維持。新pipelineの保護済みログを追加保存 |
| Grafana | 既存10.3.3、`http://localhost/grafana` | repoの専用UID2件だけをAPI管理。旧default datasourceを保持 |
| native canary | 既存生成MCPとProduct APIを隔離複製し、Project labelを付けたPodへSDK注入 | 専用5資源だけを作成・検証後に撤去。元Deployment/Service/Secret値を変更しない |

固定image/digestは[versions.json](../../../config/observability/versions.json)。常設追加はConfigMap/Deployment/Service各2件です。新CRD、RBAC、host mount、外部LoadBalancerはありません。

## 入力と保護の契約

- resourceの`project=agent-mcp-e2e-demo`と宣言済みservice名を限定します。これは送信者認証ではありません。入口はクラスタ内部で使います。
- 本文ログはOTLPのmap bodyで、`protocol`、`direction`、32桁hexの`run_id`、`protection=sanitized`、stringの`payload`を持ちます。raw文字列や対象外Projectはdropします。
- **送信元でPII/credentialを除去してから送ります。** markerだけでは安全性を証明しません。Alloyのメール・電話・認証文字列の正規表現は合成fixture向けの最終防御で、AI Sanitizer/Lakeraを代替しません。
- 未知のresource/log属性とbody keyを除去し、payloadは上限2048へ切詰め、`truncated=true`を付けます。HTTP受信上限は1MiBです。
- spanのtrace/parent ID、service、kindを保持します。動的name、未知属性、event、status messageを保管せず、役割別のoperation名へ正規化します。span links付きspanはこの契約の対象外でdropします。
- SDKのspanに個別の`run_id`や独自operationがなくても保持します。runとログはtrace IDで関連付けます。

## 描画・検証・適用

repo rootでPython3、Docker、kubectlを使います。既存`minikube` context、専用namespace、通常のTunnel入口を先に確認します。生成先は毎回新しいファイルを指定します。

```bash
python3 scripts/e2e_p3_observability.py --output /private/tmp/e2e-observability-01.json
```

固定Alloy imageの`validate`と固定Tempo imageの`-config.verify=true`で設定を検証します。imageのtag/digestはversions.jsonを使います。Tempoのflagは値必須で、初回の値なし指定は検証起動前に停止しました。

```bash
kubectl --context minikube apply --dry-run=server -f /private/tmp/e2e-observability-01.json
```

対象が専用6資源であることを確認後に適用します。namespace自体や旧観測基盤を一括再作成しません。

```bash
kubectl --context minikube apply --field-manager=agent-mcp-e2e-p3 -f /private/tmp/e2e-observability-01.json
```

```bash
python3 scripts/e2e_p3_grafana.py --output /private/tmp/e2e-grafana-preview-01.json
```

```bash
python3 scripts/e2e_p3_grafana.py --apply --output /private/tmp/e2e-grafana-applied-01.json
```

このclientは既存ローカルの匿名Admin構成用で、認証値を取得しません。専用UIDの所有が違えば停止します。作成後の再previewは変更0、旧default保持を確認済みです。

## 合成の保存経路を確認する

```bash
kubectl --context minikube -n agent-mcp-e2e-demo port-forward svc/e2e-alloy 14318:4318 --address 127.0.0.1
```

別端末で実行します。

```bash
python3 scripts/e2e_p3_probe.py --collector http://127.0.0.1:14318 --output /private/tmp/e2e-p3-probe-01.json
```

本文3件と3span、SDK形式の2spanを保存し、保護・drop・切詰め・親子IDを13項目で検査します。この入力は合成OTLPであり、実UI/A2Aの通信ではありません。

GrafanaのExploreで **Agent MCP E2E Logs** を選び、下記の`TRACE_ID`をreceiptの値へ置き換えます。ログ詳細の **Open trace** からTempoのspanを開き、spanのログリンクで戻れます。実クリックで両方向を確認済みです。

```logql
{pipeline="agent-mcp-e2e"} |= "TRACE_ID"
```

## 実生成MCPと注入SDKを確認する

既存Kong/OTel Operatorと、承認済みのProject label/namespace限定注入を使います。source名は実Deploymentを確認して置き換えます。helperはsourceのimageを実Podのdigestへ固定し、inline credentialやAPIのnamespace固有参照を拒否します。

```bash
python3 scripts/e2e_p3_native_canary.py --mcp-source default/MCP_DEPLOYMENT --api-source insurance/product --output /private/tmp/e2e-p3-native-preview-01.json
```

```bash
python3 scripts/e2e_p3_native_canary.py --apply --mcp-source default/MCP_DEPLOYMENT --api-source insurance/product --output /private/tmp/e2e-p3-native-applied-01.json
```

```bash
kubectl --context minikube -n default port-forward svc/p3-native-mcp 18081:8080 --address 127.0.0.1
```

```bash
python3 scripts/e2e_p3_native_probe.py --mcp http://127.0.0.1:18081 --collector http://127.0.0.1:14318 --output /private/tmp/e2e-p3-native-probe-01.json
```

実生成FastMCP3.4.11のCode ModeからProduct health GETだけを2回実行し、注入SDK→Alloy→TempoでAPI serverの親がMCP HTTP clientであることを確認しました。試験clientのroot spanと要求/応答ログも同じtraceへ保存します。Gateway入口、UI、A2A、LLMはこの試験に含みません。

初回はspan件数だけで待機終了し、2回目のAPI spanを到着前に判定しました。同じtraceへの後着を確認し、実親子の成立まで待つ形へ修正。初回失敗と修正後2回成功を[結果](../evidence/p3-2026-12-04/README.md)へ保存しています。

```bash
python3 -B -m unittest discover -s tests/e2e/p3 -p 'test_*.py'
```

## 停止・再開・撤去

一時forwardはその端末のCtrl-Cで停止します。native canaryは下記で専用5資源のowner labelを照合して撤去し、不存在を確認します。namespaceとSecretは削除しません。

```bash
python3 scripts/e2e_p3_native_canary.py --cleanup --output /private/tmp/e2e-p3-native-cleanup-01.json
```

常設Alloyだけの`replicas=0→1`と、再開後canaryを検証します。停止中・送信中の損失耐性はこの検査の対象外です。Tempoのstorageは1GiB上限のemptyDirで、Pod再作成時に消えます。1hの保持設定は指定済みですが、時間経過による削除は未実測です。既存Lokiの保持設定は変更していません。

Grafanaの専用datasourceはDB上のAPI管理です。既存GrafanaはemptyDirのため、再作成後には同じclientで再登録します。共有Grafanaの再起動は今回実施していません。常設6資源を撤去する場合は、ownerを確認した生成manifestの対象だけを削除し、旧Loki/Promtail/Grafanaやnamespace全体を削除しません。

## 確認済みと残る範囲

保存・保護・相互参照と、隔離した実MCP/APIのSDK traceが確認済みです。旧UI画面・Weather health・2MCP handshake/listも回帰確認します。全hopの本文emitter、Gateway exporter、常設MCP/API計装、Guide/UIのA2A/LLM結合は未完了です。

旧Loki2.6.1/Grafana10.3.3の組合せでは、本文検索が成功していてもLogs volume欄だけparse errorになります。今回も再現しました。ログ本文とTempoのtrace表示は成功し、旧基盤の更新は実施していません。Tempo datasourceのhealth APIはこのGrafana pluginで未実装の404で、実query/画面によって接続を確認しました。

公式根拠: [Alloy1.22.0](https://github.com/grafana/alloy/releases/tag/v1.22.0)、[固定版filter](https://github.com/grafana/alloy/blob/v1.22.0/docs/sources/reference/components/otelcol/otelcol.processor.filter.md)、[固定版transform](https://github.com/grafana/alloy/blob/v1.22.0/docs/sources/reference/components/otelcol/otelcol.processor.transform.md)、[Tempo3.1.1単体構成](https://github.com/grafana/tempo/blob/v3.1.1/example/docker-compose/single-binary/tempo.yaml)。

[検証全体](../README.md)・[実装状況](../STATUS.md)・[全体構成](../../ARCHITECTURE.md)へ戻ります。
