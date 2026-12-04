# P2: Kong Operator更新のpreviewと受入

> English: [README.en.md](README.en.md)

2026-12-04、G2の本人承認後に既存Kong Operatorを2.4.0（chart1.5.0/ko-crds1.3.0）へ更新し、revision7/deployedと下記の回帰を確認しました。別環境で適用する場合も共有差分のG2確認が必要です。AI GatewayやAgentの配備完了とは別です。

## 記録した回帰結果

- Operator、既存Gateway/MCP/API/UIはReady。Gateway3.15と既存runner版を維持。
- UIはHTTP200、Weather healthは100都市/12000件。旧2MCPは4 meta-toolを公開し、混在MCPはProduct healthとWeather10件/平均11.09℃がfixtureに一致。実LLM/Lakera呼出し0。
- 再reconcileによるPod入替で診断用port-forwardが切断されたため、同じServiceへ再接続して回帰をやり直した。通常Tunnelの80/443待受は別に確認する。
- Helm再renderのraw差分4件はcaBundleのPEM空白表現だけ。証明書DER hashを順序維持で比較した差分は0。旧served版へのconversion GETと永続作成なしGatewayClass server dry-runも成功。Secret本文は公開しない。
- P1のSDK注入は限定canaryの証拠で、全MCPの常設計装完了ではない。

## 変更と影響

- 既存OperatorのDeployment/Service名を維持し、公式imageをdigest固定する。MCP feature gateとKonnect controllerを維持する。
- Gateway API CRDsは既存writerが所有しているため、Operator chartからの管理を無効にする。chart既定の同CRDインストールをそのまま有効にしない。
- 対象環境のserver dry-runでは121 objects（既存98）、Kong系CRD90件のうち既存73/追加17、ValidatingAdmissionPolicy/Binding各7をrenderした。既存resourceの削除、保存versionの除外は0件。RBAC・conversion/validating webhookを含む共有変更である。
- 現行Gateway3.15、MCP runner/生成コード、業務API、Chat UI、他のAI Gateway経路を直接編集しない。controllerの再reconcileによる影響を回帰で確認する。
- 確認済み環境はKubernetes1.35.1/arm64。OperatorとAI Gateway2.3.3の公式imageはarm64/amd64を公開する。これは更新後runtimeの受入とは別。

## Preview

repoルートで、値ファイルと取得した公式chartを確認する。以下はclusterを更新しない。`--dry-run=server`の出力にはSecretが含まれるため、画面/公開ログへ出さず、privateな確認経路で扱う。

```bash
helm pull kong/kong-operator --version 1.5.0 --destination /private/tmp
```

chart1.5.0の確認SHA-256: `0ea4d14451709e07df83b70ae3381b2493d706b21f926449900eea3b0fa8204d`。再取得時は同一性を確認する。

```bash
helm upgrade kong-operator /private/tmp/kong-operator-1.5.0.tgz   --kube-context minikube -n kong-system   --reset-then-reuse-values -f deploy/kong-operator/values-2.4.0.yaml   --dry-run=server --timeout 2m
```

`--reset-then-reuse-values`は採用Helm3.14.3で使用可能。対象release/context、現在のvalues/ownership、CRD保存version、証明書lookup、追加/削除、RBACとwebhookを確認する。dry-run成功だけで変更の本人確認や実機回帰を代替しない。

## G2後の適用と回帰

本人がこの共有差分を確認した後だけ、同じ引数から`--dry-run=server`を外し、`--wait --timeout 5m`を加えて対象releaseを更新する。全CRDやnamespaceの一括削除・再作成はしない。

1. 更新前release revisionとCRDのspec/storedVersions、controller image/args、既存workload状態をprivateに保存する。Secret/token/証明書private keyを公開repoへ入れない。
2. 既存CA/Secretを再利用できることと、Gateway API CRDの管理が移っていないことを確認する。
3. Operatorのrollout、既存DataPlane/MCPのReadyを確認する。
4. Weather health100都市/12000件、旧2MCPのinitialize/tools-list（4 meta-tool）、混在MCPのProduct healthとWeather集計、既存UIのGETを再確認する。
5. Provider送信/費用枠の確認前にはLLM/Lakeraを呼ばない。合否と残差分を保存する。

## Backoutの境界

controller/configurationの切戻しは更新前revisionを確認して実行する。今回の確認ではrevision6であるが、別環境や再実行時に固定で使わない。

```bash
helm rollback kong-operator PREVIOUS_REVISION   --kube-context minikube -n kong-system --wait --timeout 5m
```

Helm rollbackはCRD削除や保存済みobjectの逆移行を保証しない。追加CRDは残し、既存CRDの復元は保存versionとobject互換を確認した別操作とする。既存保存versionの除外、所有競合、想定外の削除、復旧不能が判明した場合は適用しない。operator/旧MCP/API/UIの回帰を再実行して切戻し結果を確認する。

## 次の段階

専用AI Gateway2.3.3のKonnect/Kubernetes資源、両Guide、Alloy/Tempo、実KongAI/guardは別の実装・受入である。[現状](../STATUS.md)、[配置契約](../../development/kubernetes-target.md)、[検証全体](../README.md)を参照する。

- [専用AI Gatewayのpreviewと接続確認](ai-gateway.md)
