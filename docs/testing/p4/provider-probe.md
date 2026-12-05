# Geminiの有限実接続canary

> English: [provider-probe.en.md](provider-probe.en.md)

KongAIキーのStore投入は完了しています。このcanaryは、専用AI Gateway2.3.3のVault参照とGeminiのOpenAI互換buffered応答・toy tool・usageを実際に確認する次の段階です。**未適用・実送信0件・費用枠は本人確認前**。[P4](README.md)へ戻れます。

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

## 送信と費用の上限案

- 試験全体でクライアントPOSTは最大8件。通常は認証負例2＋通常応答1＋toy tool往復2の5件。SDK/専用DPの自動retryは0。
- 1要求のbodyは4096 bytes以下、出力要求は最大1024 tokens。実際のUser質問/PII/顧客データを使わず、公開markerと数値17だけを送る。
- Model設定単価は入力0.75/出力3.75 USD per million tokens。設定単価ベース概算はUS$0.1未満、本人へ確認する利用枠は**US$1まで**。レスポンスusageによる換算は実請求照合の代わりにはしない。料金/targetが承認時のbindingと変わったら送信せず再確認する。
- Lakera/MCP/業務API/A2Aタスク、Opus切替は0件。新規有償契約や利用枠拡大は行わない。

今回は合成入力でのProvider互換だけです。採用済み3段guard、保護本文、全hop trace、常設UI/Guide/ghcr、実業務golden、Cost Managementの全イベント照合の受入へ読み替えません。通常UIをこの未保護canaryへ向けません。

## 実行前後

本人確認後、operatorは同saved plan/hash・CP owner・対象5件の不存在・Model bindingと単価を照合し、別のcallerキーを生成して作成します。キー値をplan/argv/Gitへ出さず、既存KongAIキーは読み直しません。readback/DP反映後、既存Serviceへloopback限定port-forwardを作り、[SDK probe](../../../tests/e2e/p4/provider-probe.mjs)を一度実行します。

```bash
node tests/e2e/p4/provider-probe.mjs --execute=true --base-url=http://127.0.0.1:LOCAL_FORWARD_PORT --output=/PRIVATE/NEW_PROBE_RECEIPT.json --max-requests=8
```

callerキーはプロセス環境`E2E_PROVIDER_PROBE_CALLER_KEY`だけから供給。probeは既存Guideの固定AI SDK7.0.92/OpenAI-compatible3.0.44を使います。接続先はloopbackに限定し、redirect、stream、別model、巨大body/応答、要求上限超過を拒否。toolは値17を1度返すローカル関数だけです。応答はmarker一致・tool回数/結果・数値usage・安全な要求IDだけを保存し、生の本文/header/例外は記録しません。

成功/失敗ともport-forwardを停止します。作成receiptの**当該5 IDだけ**を照合し、Model→Group/Credential/Consumer/Strategyの依存順に撤去previewを作ってcleanupします。CP/既存4認証資源/2secret/Agent/namespaceは削除しません。部分成功は返却IDを保存し、無条件の再createや再送はしません。全体8要求を超える追加試験は別判断です。

## 事前検証

現時点はread-only planと[ローカルfixture](../../../tests/e2e/p4/provider-probe-fixture.mjs)だけです。固定モデルとの正常5要求/toy tool往復と、上限1要求での停止、caller値の非出力の2契約が成功。実KongAIの応答ではありません。full canary、初回secret解決、Model/料金の実測は本人確認後です。
