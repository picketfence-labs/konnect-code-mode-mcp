# Konnect管理のKongAI認証を準備する

> English: [kongai-auth-preview.en.md](kongai-auth-preview.en.md)

専用CP `agent-mcp-e2e-demo`はKonnectに登録済みです。CPを作り直さず、その配下にKongAI認証の参照先だけを追加するpreviewです。**CREATE4、UPDATE/DELETE0、未適用**。[P4](README.md)へ戻れます。

## CP・ライセンス・モデル認証

| 項目 | 供給方法・現在地 |
|---|---|
| 管理面 | Konnectの既存CP。DPは同じMinikube内の2DPを維持 |
| DPライセンス | Konnectから自動供給。両DPはKonnect mode/data_plane/Readyで、静的license env/fileを追加していない |
| モデル利用認証 | KongAIが発行するキーを専用Konnect Config Storeに保持し、ProviderがVault参照する案。値の投入は未実施 |

[Konnectのライセンス](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license)は接続DPへ自動継承されます。KongAIを呼び出すProviderのX-API-Keyも別途必要です。ライセンスを抽出してProviderへ渡したり、管理PATをモデル/Agentへ渡したりしません。ライセンスの有効期限/更新周期を実験した証拠ではありません。

## 4件のpreview

| 資源 | 名前・設定 |
|---|---|
| Config Store1件 | `e2e-kongai`。作成時は空 |
| AI Vault1件 | `e2e-kongai`、type=konnect。上記StoreのIDを`!ref`で参照 |
| Gemini Provider1件 | `e2e-kongai-openai`、type=openai。X-API-Keyは`{vault://e2e-kongai/gemini-api-key}` |
| Opus Provider1件 | `e2e-kongai-anthropic`、type=anthropic。X-API-Keyは`{vault://e2e-kongai/opus-api-key}` |

正本は[`config/konnect/e2e-kongai-auth.yaml`](../../../config/konnect/e2e-kongai-auth.yaml)。どちらも既存KongAI Providerのtype/header名を参照しています。キー値を取得・複写したものではありません。[AI Vaultの公式契約](https://developer.konghq.com/ai-gateway/entities/ai-vault/)に従い、header値全体をVault参照にします。

Model/Policy/caller credential、CP/証明書/ライセンス、Pod/既存UI、共有Gatewayを変更しません。Modelがまだないため、4件の作成だけで推論経路を有効化しません。実KongAI/Lakera送信と新規有償契約は含みません。[保存planの安全な要約](../evidence/p4-2026-12-04/kongai-auth-plan-20261205.json)。完全planの管理IDはprivateなProject記録です。

## 適用とキー投入の順序

1. 既存CPのownerと、この4CREATEのsaved plan/hashを確認する。会話で確認後に同じplanを適用し、返却ID・Vault→Store・Provider参照をreadbackする。共有資源をadoptしない。
2. 環境ownerが、権限のあるKonnect操作で上記Storeへ`gemini-api-key`と`opus-api-key`を設定する。両Modelに同じキーが使えると確認できた場合だけ同値にできる。Chat/Gitへ値を書かない。今回のpreviewにsecret値の読取/投入は含まない。
3. 値を再取得せず参照設定を確認する。実Model/3段guard/caller認証、実送信と費用枠のpreviewを別途完成させ、確認後に初回の実推論を検証する。

導入済みkongctl1.13.0はこのStore/Vault/Provider宣言をplanできますが、Config Store secretの宣言fieldは未公開です。新しいWeb資料のsecret宣言をそのまま実行せず、ownerのキー投入経路を確認します。Konnect UIの具体的なラベル/入力画面は未照合で、agentがUI操作する手順にはしていません。

最初のConfig Store display_nameには空白が使えずplanが停止したため、`E2E-KongAI-credentials`へ修正して同じ4件をplanしました。実適用・キー参照のruntime解決・推論互換は未実証です。

## 切戻し

未適用のため現時点の切戻しは不要です。作成後に不要になった場合は、所有を再確認し、新しいProvider2件→Vault→空Storeの順に撤去previewを作ります。キー投入後やModelが参照した後は、参照/secret保持の影響を改めて確認します。既存CP、Agent2件、共有Store/Provider、ライセンスは撤去対象外です。
