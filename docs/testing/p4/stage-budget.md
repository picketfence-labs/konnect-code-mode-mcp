# 段階台帳とgrant発行

[English](stage-budget.en.md) / [S0 harness](s0-harness.md)

## 実装範囲

段階台帳は、1 runで発行するgrantの最大枠を送信前に永続予約します。アプリ側のv2 profileは同じPod/process・instance ID・カウンタを維持したまま段階を切り替え、全体と段階の両上限を検査します。既定は従来のv1 profileです。新profileの選択は`E2E_VALIDATION_STAGE_LEDGER=1`で、grantが供給されるまではdisarmedです。

`shared/validation-stage-ledger.mjs`はhost operatorの台帳とファイル発行、`shared/runtime-controls.mjs`は送信制御、`scripts/e2e_p4_stage_grant.mjs`は明示操作のCLIです。CLIはnetwork/Podへの書込みを行いません。アプリ自身が起動時に台帳を初期化したりgrantを自動発行する経路はありません。

## 固定上限と会計の意味

| 段階 | roleと要求枠 |
|---|---|
| S0 | 実モデルgrantの割当なし |
| S1 | probe4 |
| S2 | insurance12、weather12 |
| S3 | ui16、insurance24、weather24 |
| reserve | probe4 |

role合計はui16、insurance36、weather36、probe8で、全96要求です。設定単価換算US$10を枠に比例配分し、段階USD枠は切上げず丸めます。台帳は実使用量や請求額ではなく、発行可能な最大枠を保持します。未使用枠・取消し・不確かな発行でも同run内で返却しません。実usageと未知課金の予約保持は既存の会計event/transportが担当し、実請求hard capの保証は加えていません。

probeはS1→reserve、GuideはS2→S3、UIはS3だけです。次のgrantは、同じlive instanceのidle checkpoint（attempts/spent/reserved/stopped/stage）へ結び付けます。process/Pod変更、段階の再発行・飛越し、stopped/未完了予約を使った継続は拒否します。role累積counterをゼロへ戻さず、段階開始値からの差分も制限します。

## operatorの入力と操作

staged v2 runtimeでは`E2E_VALIDATION_STATE_DIRECTORY`をcanonical absolute pathの専用process directoryに設定し、`E2E_VALIDATION_GRANT_FILE`をその中の`active-grant.json`にします。親はアプリUIDが書ける既存volumeとし、process directory自体は起動時にmode0700で排他的に作ります。既存directory・不適切なowner/mode・symlink・書込み失敗では停止し、restart時に自動resetしません。これはsourceの準備で、稼働volume/envの追加はまだ行っていません。通常v1は従来どおりです。

`state.json`はmode0600の固定診断fieldで、descriptor、checkpoint、sequence、idleを保持します。atomic rename/fsyncで起動時と送信前後に更新し、並行中はidle=falseです。ただしfileが見えるだけでは発行できません。rename成功後のdirectory fsyncが失敗すると、停止したruntimeのidle fileが残り得るためです。

runtimeのgrantごとに、trusted operatorが新規入力を止め、同じlive Pod/container・image・process/instanceを照合し、新しい32桁hex nonceを指定してそのprocess内の`budget.runtimeHandoff(nonce)`を取得します。この結果はpublish全体の成功後だけ作り、nonceとinstance/sequence・state digestを結び付けます。結果を`GRANT_REQUEST_FILE`にして`--handoff-nonce HANDOFF_NONCE`を指定してください。CLIはstate fileそのもの、別nonce、digest改変、busy/stopped/予約ありを拒否します。以前のhandoffを流用しません。手動descriptor/checkpoint形式は従来のtrusted host用として維持し、runtime publish成功の代用にはしません。handoff JSONはoperatorや同UIDコードへの認証署名ではありません。process内APIは実装済みですが、Pod側の検証済み取得・配送bridgeはまだ未接続です。

取得後のprocess生存・idle維持にはoperatorの調整が必要です。transportも実counter/checkpointを照合するため、競合を自動resetで回避しないでください。

UIは既存`instrumentation.ts`のa2a起動処理からbudgetを初期化し、Guideはlive起動時に初期化します。staged v2では成功・HTTP失敗・例外・usage欠落のterminal accountingを固定fieldと検証済みtrace IDだけで出力します。任意のtrace取得・property参照だけの例外ではtraceを空にして固定eventを出し、ログ出力自体の失敗では従来の送信停止を維持します。checkpointの書込み失敗は新規送信を止めます。送信後の失敗で既知spendや未知予約を取り消さず、remoteの停止・配送済みgrantの失効を保証しません。

repo rootで実行します。`LEDGER_DIRECTORY`はoperator所有・mode0700のcanonical absolute path、`RUN_ID`は同runの32桁hexです。この場所をrunの途中で変更・再作成しません。`GRANT_REQUEST_FILE`はmode0600のJSONで、実processが返すv2 descriptorとidle checkpointだけを`descriptor`/`checkpoint`に収めます。Pod UID・instance ID・単価/枠を手入力で推測せず、operatorがlive出典を照合します。CLIは任意JSONの本人性やPod出典を認証しません。

`GRANT_EXPIRES_AT_MS`は現在より後、2時間以内のepoch millisecondsです。例はWeatherの最初のS2枠です。init/issue/stopは`--execute`が無ければ書込みません。snapshotは読取だけです。

```sh
node scripts/e2e_p4_stage_grant.mjs init --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --execute
node scripts/e2e_p4_stage_grant.mjs issue --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --request-file "$GRANT_REQUEST_FILE" --grant-file "$LEDGER_DIRECTORY/grant-S2-weather.json" --stage S2 --expires-at "$GRANT_EXPIRES_AT_MS" --execute
node scripts/e2e_p4_stage_grant.mjs snapshot --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID"
node scripts/e2e_p4_stage_grant.mjs stop --directory "$LEDGER_DIRECTORY" --run-id "$RUN_ID" --execute
```

発行先は同じprivate directoryの`grant-*.json`だけです。発行枠とdigestをfsync/atomic renameで台帳へ確定してから、mode0600のgrantファイルを作ります。origin markerと排他的lockを保持し、台帳欠落・曖昧終了を自動初期化や自動再試行で消しません。不確かな書込みは枠を保持して新規発行を停止します。lockを消す、古いsnapshotへ戻す、run IDを別rootへ使い回す復旧は自動実行しません。

Podへの配送は既存workload writerの別工程です。稼働Pod/processと受領ファイルのUID/mode/digestを照合し、アプリUID所有の400/600ファイルとして渡す必要があります。新image/volume/envと常設grant配送は今回未適用・未受入です。`stop`はhostの新規発行を止めます。配送済みgrantの失効やin-flight/remote処理の取消しは代行せず、配送先ファイルの撤去とprocessの停止・受領確認を別に行います。

このファイル台帳はtrusted single-operatorのlocal POSIX filesystem向けです。NFS、同UIDの敵対者、operatorによる全管理root削除/任意rollbackへの耐性を保証しません。アプリへ台帳全体の書込権限を付与する構成は採っていません。

## S0-16と検証結果

S0-16は一時host clientだけでv2 transportを作り、実networkを使わない固定Responses4件でS1相当の段階枠を消費します。次の要求だけを実Gateway向けに切り替え、`validation_stage_request_limit`がfetch前に拒否することを検査します。既存のUI/Guideやlive S1–S3を有効化する操作ではありません。台帳は予約4を保持してstopし、active grantを除去します。

専用の実Gateway/CP16/Kubernetes7構成で、この送信0・PII/Guard/Provider到達0、撤去と元Gateway復帰を確認しました。HTTP応答とGatewayの新しいlog/traceは発生しないため、これらを漏出検査PASSにせず未実行として保持します。観測のない面を除外して全S0受入に繰り上げません。

既存24＋段階16のNode40条件はhost23.6.1と固定Guide imageのNode22.23.5/UID10001/read-only/network noneで成功し、Python P4全97条件もrepo配置で成功しました。初回のflat候補コピーで3件の相対pathエラー、移動後の並行テストで動的import先1件のエラーを検出し、正しい実配置で修正・再検証しました。期待値や実装の拒否条件を弱めていません。

## 例外時の計数と撤去

active grantは直接unlinkし、`ENOENT`だけを既に不存在として許容します。検索権限不足や他のI/O失敗は撤去成功としません。子が同runの構造化FAILを返した場合も、schema・run ID・固定enumを検査した`budget_cleanup`の2結果だけを親reportへ投影します。全体FAILとGateway送信数未確認は維持し、子の自由記述やraw例外は転記しません。

子process起動後のtimeout・解析不能・不正な計数reportでは、Gateway送信数を`UNCONFIRMED`とします。有効な同runの計数reportを検査できた場合だけ0を確定します。台帳の発行停止とactive grant撤去は独立に試行し、`cleanup.ledger_stop`と`cleanup.active_grant_removal`を別々に返します。一方の失敗をもう一方の成功で隠さず、停止処理の例外でも撤去を省略しません。この修正は非推論の回帰で検証し、当初の実機receiptは変更しません。

## 受入と残る範囲

実装者による検証です。独立review、全sink routing/sampling/retention、稼働UI/Guideへのv2 profile/image/grant配送、実Provider/Guardと業務受入は残ります。S0-16のhost client成功をPod配送・実LLM・全S0合格の証拠へ転用しません。live disarmed/Search保留を維持します。
