# Geminiの有限実接続canary

> English: [provider-probe.en.md](provider-probe.en.md)

12/6、本人承認後に専用AI Gateway 2.3.3でCanaryを実施しました。**認証負例2件は401で成功しましたが、正しいcallerキーを付けた通常要求も401となり、3 POSTで停止しました。** Geminiの本文・tool・usageは未確認です。試験資源5件と一時転送は撤去済みです。[実測JSON](../evidence/p4-2026-12-04/provider-probe-result-20261206.json)と[P4](README.md)を参照してください。

## 専用5件だけを作成する

[`e2e-provider-probe.yaml`](../../../config/konnect/e2e-provider-probe.yaml)は既存CPをlookupし、以下のCREATE5/UPDATE・DELETE0をplanしました。CPや既存のStore/Vault/Provider、共有Gateway、UI/Guide/Source/Podは変更しません。

| 資源 | 用途 |
|---|---|
| key-auth Strategy | header `X-E2E-Probe-Key`のみ。body/queryから読まず、上流へcredentialを転送しない |
| Consumer | 専用`e2e-provider-probe-client` |
| Credential | 新しいcallerキーを`!secret`で供給。TTL1800秒。KongAIの共通キーとは分離 |
| Consumer Group | 専用Consumerだけを所属させ、ModelのACLで許可 |
| Model | `e2e-provider-probe`。Gemini targetのみ、OpenAI generate、buffered、payload logging=false、SDK/専用DP retry0 |

Modelは`/e2e/provider-probe/v1/chat/completions`、本文modelは`e2e-provider-probe`で固定。targetは指定`source=kongai`の`gemini/gemini-3.8-flash`と同じupstreamです。URLは実行時の非秘密bindingから供給し、承認時の既存host/pathと照合します。providerは作成済み`e2e-kongai-openai`、auth override=false。Gateway timeoutはconnect/write10秒・read30秒です。[安全なplan要約](../evidence/p4-2026-12-04/provider-probe-plan-20261205.json)。完全plan/実IDはprivate管理側に保存します。

## 承認された送信と費用の上限

- 試験全体でクライアントPOSTは最大8件。通常は認証負例2＋通常応答1＋toy tool往復2の5件。SDK/専用DPの自動retryは0。
- 1要求のbodyは4096 bytes以下、出力要求は最大1024 tokens。実際のUser質問/PII/顧客データを使わず、公開markerと数値17だけを送る。
- Model設定単価は入力0.75/出力3.75 USD per million tokens。設定単価ベース概算はUS$0.1未満、本人が承認した利用枠は**US$1まで**。レスポンスusageによる換算は実請求照合の代わりにはしない。料金/targetが承認時のbindingと変わったら送信せず再確認する。
- Lakera/MCP/業務API/A2Aタスク、Opus切替は0件。新規有償契約や利用枠拡大は行わない。

今回は合成入力でのProvider互換だけです。採用済み3段guard、保護本文、全hop trace、常設UI/Guide/ghcr、実業務golden、Cost Managementの全イベント照合の受入へ読み替えません。通常UIをこの未保護canaryへ向けません。

## 実行前後

新たな試行を行う場合、operatorは対象のpreviewと確認を揃え、saved plan/hash・CP owner・対象5件の不存在・Model bindingと単価を照合し、別のcallerキーを生成して作成します。キー値をplan/argv/Gitへ出さず、既存KongAIキーは読み直しません。readback/DP反映後、既存Serviceへloopback限定port-forwardを作り、[SDK probe](../../../tests/e2e/p4/provider-probe.mjs)を一度実行します。

```bash
node tests/e2e/p4/provider-probe.mjs --execute=true --base-url=http://127.0.0.1:LOCAL_FORWARD_PORT --output=/PRIVATE/NEW_PROBE_RECEIPT.json --max-requests=8
```

callerキーはプロセス環境`E2E_PROVIDER_PROBE_CALLER_KEY`だけから供給。probeは既存Guideの固定AI SDK7.0.92/OpenAI-compatible3.0.44を使います。接続先はloopbackに限定し、redirect、stream、別model、巨大body/応答、要求上限超過を拒否。toolは値17を1度返すローカル関数だけです。応答はmarker一致・tool回数/結果・数値usage・安全な要求IDだけを保存し、生の本文/header/例外は記録しません。

成功/失敗ともport-forwardを停止します。作成receiptの**当該5 IDだけ**を照合し、Model→Group/Credential/Consumer/Strategyの依存順に撤去previewを作ってcleanupします。CP/既存4認証資源/2secret/Agent/namespaceは削除しません。部分成功は返却IDを保存し、無条件の再createや再送はしません。全体8要求を超える追加試験は別判断です。

## 実測と未確認

| 要求 | 実測 | 判定 |
|---|---|---|
| callerキーなし | HTTP 401 | 認証負例は期待どおり |
| 誤ったcallerキー | HTTP 401 | 認証負例は期待どおり |
| 正しいcallerキー付き通常応答 | HTTP 401 | 未達。Gateway側かKongAI側かは未確定 |
| toy tool往復・数値usage | 未実行・未取得 | 互換性と料金を未確認 |

最初の5 CREATE後、CLI 1.30.0が残TTLの自然減少とAPI非返却の`managed_by`をCredentialのDELETE＋CREATEとして再planしました。補助処理は送信前に停止し、callerキーを破棄しました。本人が同一Consumer・TTL1800秒のCredential再発行だけを追加承認し、DELETE1／CREATE1後に一度だけprobeを実行しました。再planの2差分は分類し、適用していません。

通常のdelete planはCredentialを含む5件ではなく4件を出しました。CLIが出した当該Credentialの正確なDELETEを組み合わせ、作成receiptのIDを照合してModel→Group→Credential→Consumer→Strategyの順で撤去しました。CP manifestは削除入力に含めていません。元Credentialの撤去1件と、再発行後の現存5件を合わせ、全作成IDの撤去を確認しました。既存Agent2・Provider2・Vault1・Store1のID一覧は元どおりです。

専用DPのaccess logでも3件の401を確認しましたが、記録したstatus／request IDと既存ログだけでは拒否した層を確定できません。初期KongAIキーの値は再読・変更していません。Geminiの成功・初回Vault解決・実上流到達・実請求額を確認したとは扱いません。実請求額は不明です。Lakera／MCP／業務API／A2A／Opusの要求は0件です。

[ローカルfixture](../../../tests/e2e/p4/provider-probe-fixture.mjs)の2契約は、正常5要求のtext/toolフローと、上限1要求での停止・caller非出力を確認した合成試験です。今回の実401を成功へ読み替えません。次はnative caller認証・CP→DP反映・KongAI認証の層を特定し、追加実行が必要なら差分と残り要求枠をpreviewします。自動再送は行っていません。
