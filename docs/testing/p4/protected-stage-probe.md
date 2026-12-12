# 保護経路のS1 host probe

[English](protected-stage-probe.en.md) / [段階台帳](stage-budget.md)

このoperatorは、専用Gatewayの保護経路を有限な合成要求で確認するための明示実行CLIです。実Provider／Lakera送信の承認後に使います。アプリの起動処理からは呼ばず、UI／Guide Podのgrant配送やarmを行いません。

## 実行範囲

正常な地理質問（Tokyo）、架空PIIを含む算数質問（17）、固定toy tool呼出し、toy tool結果の4 POSTをS1枠で送信し、reserve枠からprompt injection負例を1 POST送信します。最大5 POST、要求本文4096 bytes、出力1024 tokens、応答65536 bytes、要求45秒以内、全体5分、自動再送0です。予定上は実モデル最大5／Lakera最大10要求ですが、下流到達数は独立観測で確認します。

runごとに固定host root以下の一意directoryを排他的に作り、親fsync後にS1／reserve各4枠を発行します。macOSは`/private/tmp/task249-stage-ledgers/<run-id>`、Linuxは`/tmp/task249-stage-ledgers/<run-id>`です。configで別rootへ移せず、同runの別endpoint・並行実行も追加発行しません。8枠・設定単価換算USD0.833333332を保持し、未使用分を返却しません。実請求／Lakera料金のhard capではありません。

## 操作

repo rootで、Node22と既存runtimeを使います。既定は読取説明だけです。

```sh
node tests/e2e/p4/protected-stage-probe.mjs --describe
node --test tests/e2e/p4/protected-stage-probe.test.mjs
```

実行時は必須の承認済みrun IDとlocalhost専用forward URL、および任意のexpected_guard_statusを、operator所有mode0600の新しいJSONへ保存します。キーは既存の専用Secret供給経路からhost processの`E2E_S1_CALLER_KEY`へだけ渡し、argv・config・ログへ置きません。configはendpointとrun_id、および任意のexpected_guard_statusだけを受け付けます。

```json
{"endpoint":"http://127.0.0.1:18080/e2e/llm/v1/chat/completions","run_id":"<approved 32 lowercase hex characters>","expected_guard_status":400}
```

`PRIVATE_CONFIG`はこの0600ファイルのcanonical absolute pathです。

```sh
node tests/e2e/p4/protected-stage-probe.mjs --execute --config="$PRIVATE_CONFIG"
```

run directoryを削除・初期化して再実行しません。実行後は当回forwardだけを終了します。専用CP／Pod／既存keyは残し、同runの台帳は後続段階の発行と証跡のため保持します。

## 判定と終了

陽性は数値usageと固定結果を要求します。HTTP失敗・通信失敗・usage欠落は以後停止して未知予約を保持します。第5回の事前指定したstatus（省略403）は、同attemptの固定terminal会計と5件の会計保存成功が揃う時だけ拒否候補にします。Lakera起因／Provider未到達、PII上流非露出、全sink、実請求、Pod配送、S2/S3の成功へは広げません。

receiptは本文・ヘッダー・raw例外を保存せず、request IDはSHA-256だけを保存します。toy toolの応答はrole・call ID・固定名／引数を検査し、必要fieldだけで継続messageを作ります。

active grantを直接unlinkし、ENOENT以外は失敗として残します。会計保存・撤去・台帳読取・最終保存の失敗では発行停止を独立に試み、非0終了にします。最終receiptが保存できない場合は完全性未確認です。既知支出と未知予約は取り消しません。発行停止は配送済みgrantや既に開始したremote処理の取消しを意味しません。

同一runの単一trusted operatorとlocal POSIX filesystemを想定し、管理root全体の手動削除／置換、敵対的な同UID、別hostとの一意性は保証しません。ローカルfixtureは実送信せず、CIもfixtureだけを実行します。

期待する拒否statusは、Policy modeと受入条件を照合してscopeを固定する際に決めます。`expected_guard_status`は400か403だけを追加指定でき、省略は従来の403です。参照した2.3系RC sourceではrejection_mode=noneは400、stealth/verboseは403を返します。稼働imageとの完全な版対応は別に確認します。200を拒否成功として指定することはできず、過去の200不合格も変更しません。
