# KongAI認証を宣言的に管理する

> English: [kongai-auth-preview.en.md](kongai-auth-preview.en.md)

専用Konnect CP `agent-mcp-e2e-demo`配下にStore1、Vault1、Provider2を作成・readback済みです。CP/自動ライセンス/Model/Pod/共有Gatewayは変更せず、実LLM/Lakeraは0件。**既存の共通Virtual Keyから2secretを宣言的に投入し、再plan0を確認済みです。** [P4](README.md)へ戻れます。

## 宣言の役割

| 正本 | 管理対象 |
|---|---|
| [`e2e-kongai-store.yaml`](../../../config/konnect/e2e-kongai-store.yaml) | 専用Store `e2e-kongai`（表示名`E2E-KongAI-credentials`） |
| [`e2e-kongai-auth.yaml`](../../../config/konnect/e2e-kongai-auth.yaml) | type=konnectのVaultとGemini/Opus Provider。ProviderのX-API-Key全体をVault参照する |
| [`e2e-kongai-secrets.yaml`](../../../config/konnect/e2e-kongai-secrets.yaml) | `gemini-api-key`、`opus-api-key`の2secret。値は`!secret`の遅延環境参照 |
| [`e2e_p4_kongai_secrets.py`](../../../scripts/e2e_p4_kongai_secrets.py) | 専用CP/Store/namespaceを照合し、上記2secretのCREATEだけを計画/実行。UPDATE/DELETE/他資源を拒否 |

キー実値はGit/Chat/plan/receipt/CLI引数へ置きません。新CLIは[遅延secret](https://developer.konghq.com/kongctl/declarative/secrets/)を実行直前に解決します。保存済み値はAPIから返らないため、既存Provider/Storeからコピーできるとは扱いません。初期供給元には本人の環境変数、又は本人所有・mode0600/0400の単一キーfileを使います。helperは明示されたfileだけを読み、sourceを変更せず、鍵保管先やDP cacheを探索しません。

CP/ライセンスは[Konnect自動供給](https://developer.konghq.com/konnect/#how-do-i-get-a-konnect-license)を維持します。両DPはKonnect mode/data_plane/Ready、静的license env/file mountの追加なし。KongAI呼出しのキーはProvider認証として別途必要です。管理PATをModel/Agentへ渡しません。

## CLIを固定する

この操作はkongctl **1.30.0**を明示パスで使います。既存のグローバルCLIは更新しません。[公式release](https://github.com/Kong/kongctl/releases/tag/v1.30.0)のOS/arch別assetとchecksumsを照合します。今回のdarwin arm64 ZIP SHA-256は`e36218ab3f63850a558ad3cd0a07e09c5352b5c7d199ed84696f6d9afc1d751c`です。別archのchecksumへ流用しません。

1.13はsecret宣言がなく、ref marker/非表示auth値だけの3差分を出しました。1.30への対応では、今回作成したVault/Provider3件の当初project namespace管理metadataだけをdry-run後に補完。設定/資格情報/共有資源の変更はなく、Store/Vault/Providerの再planは0差分です。新環境では最初から同じCLIで作成します。

## 実値なしでplanする

repo rootで実行します。`GATEWAY_ID`と`STORE_ID`は自分の専用CP/Storeのmetadata、CLI pathはchecksum照合済みの実体へ置き換えます。出力先は新しいGit外のprivate directoryです。初期キーが未設定でもplanできます。

```bash
python3 scripts/e2e_p4_kongai_secrets.py --kongctl /PATH/TO/kongctl --gateway-id GATEWAY_ID --store-id STORE_ID --output-dir /private/tmp/NEW_SECRET_PLAN
```

helperは`e2e-ai-gateway.yaml`＋Store＋secret宣言だけを読みます。Vault/Provider/Agent/Modelの更新はこの操作へ混ぜません。planは新secret最大2件と、遅延元`E2E_KONGAI_GEMINI_API_KEY`/`E2E_KONGAI_OPUS_API_KEY`だけを保存します。

## 初期キーを供給して代行投入する

キーfileはGit外へ置き、UTF-8のrawキー1行と末尾改行だけにします。Bearer prefix、JSON、複数行は受け付けません。又は上記2環境変数を実行プロセスへ供給します。helperは値の有無を含む全入力を確認してから、公式US APIへ作成します。Gemini/Opusに同じキーが使えると本人が確認した場合だけ、両flagに同じfileを指定できます。

確認済みの対象/供給元に対して次を使います。実際の値はCLI環境にだけ渡り、argvへ入りません。

```bash
python3 scripts/e2e_p4_kongai_secrets.py --kongctl /PATH/TO/kongctl --gateway-id GATEWAY_ID --store-id STORE_ID --output-dir /private/tmp/NEW_SECRET_APPLY --apply --gemini-key-file /PRIVATE/GEMINI_KEY_FILE --opus-key-file /PRIVATE/OPUS_KEY_FILE
```

secretが既に存在すれば回転しません。追加UPDATE/DELETEや別Store/CPの変更を検出したら停止します。API失敗/部分成功は自動retryせず、値を含まないreceiptを保持。書込結果の一時reportは必要な件数だけ抽出して削除し、ユーザーのsource fileは削除しません。再plan0を確認して終了します。新規キー発行、既存キー更新、実Provider推論/費用枠はこのhelperの操作外です。

## 確認済みと残り

- 当初plan `23fd5dee…`の4CREATEが本人承認後に成功。Store→Vault ID、Provider metadata、通常UI/両Guide Card200を確認。
- 公式CLI1.30.0の実値なしsecret planはCREATE2/UPDATE・DELETE0。値はなく環境変数名だけ。供給元確認後に2CREATE成功し、再plan0を確認済み。
- scope逸脱・回転・literal値・symlink/公開mode・入力不足を拒否する7試験が成功。fake CLIによる投入/再plan0と、plan/receipt/出力へ値を残さないことを含む。実キーの投入成功やKongAI互換の実証ではない。
- [適用・宣言管理の要約](../evidence/p4-2026-12-04/kongai-auth-apply-20261205.json)。[当初plan](../evidence/p4-2026-12-04/kongai-auth-plan-20261205.json)は履歴。

今回の初期投入はCodexが代行済みです。旧BuildAI設定ProjectのKongAI移行記録から本人所有の共通キー保管先を特定し、ID/Principal/modeを照合してプロセス環境へだけ供給しました。元キーの再発行/更新や実推論は行っていません。値なしの再実行も0変更です。新環境では確認済みの入力元を使って同じhelperを実行します。次のModel/3段guard/caller認証と実送信・費用のpreviewは別途完成させます。キー投入だけで推論を開始しません。撤去/回転は参照とsecret保持の影響を確認し、新しいpreviewを作ります。
