# S0 Gateway検証の準備と1 variantの確認

> English: [s0-harness.en.md](s0-harness.en.md)

S0の接続準備に使うdeveloper向けツールです。固定Provider・模擬Guard、実PII RPCの観測とfault中継、1 variantだけを送るGateway client、限定log/trace収集を提供します。**実GatewayでのS0合格は未確認です。** unit fixtureの成功と、実Gateway/実NLPの結果を区別してください。

## 独立review後の検査範囲

処理成功数とは別に全5 hopの到着数を記録します。上限・deadline・不正本文等で拒否した到着も数え、余分な到着や計数欠落は不合格にします。過去の実機receiptはこの計数を持たないため、処理されたhop数とclient単一POSTの証拠として保持し、下流再到着ゼロの証明には使いません。修正版のローカル回帰結果で過去の実機結果を遡って更新しません。

下流fixtureの鍵検査は、固定合成credentialの本文・ヘッダー内の値と`E2E-Runtime-Key`ヘッダー名に限ります。PII relayは同ヘッダー名を検査し、実PIIへの送信ヘッダーを組み直します。任意の実caller/hop鍵値が下流本文や別名ヘッダーへ漏れていないことは未確認です。reportの`credential_inspection`と下流面の`runtime_key_values_scanned=false`がこの範囲を示します。client/選択済みsinkに供給した鍵値の検査とは区別してください。TempoはJSONプロパティ名に加え、OTLP属性の`key`値と入れ子のKeyValueも検査します。

既存の26は試験ラベル別の実行数です。`S0-05-request`と`S0-05-response`は同一のtool往復刺激を使い、requestのtool schemaとresponseのtool構造を別のassertionとして検査します。独立した方向別の2刺激ではありません。reportは共通の`stimulus_group`を示します。

## 適用前に揃えるもの

既存の専用AI Gateway 2.3.3に、S0専用Model/Policy/認証と閉じた内部転送先を用意してください。CP/Kubernetesの適用、image供給、正確なHTTP status/timeout、停止・切戻し、Pod/Service/EndpointSliceの照合と必要な独立reviewは別の実行判断です。このツールは資源を作成せず、承認や実行枠を発行しません。

実PIIサービスは採用済みのimage/profile/NLP設定を維持します。JSON-RPCはHTTP `POST /`、methodは`llm.v1.sanitizePrompt`です。`/llm/v1/status`はhealthでありRPC先ではありません。S0専用fixtureに次のportを用意する設計です。Serviceや転送はまだ配備していません。

| port | 用途 |
|---|---|
| 8080 | 固定Provider、模擬Guard、health、非秘密evidence |
| 8081 | 入力Sanitizerから実PIIへのRPC中継 |
| 8082 | 出力Sanitizerから実PIIへのRPC中継 |

入力・出力Policyのhost/portを対応する中継portへ向けるS0専用差分が必要です。中継はrequest/response bytesを変えず、incoming credentialsも転送しません。通常PII source/image/profileを変更せず、runtimeにJSON変換や独自のマスク処理を入れません。原文metadataはPII RPC境界の意図的な観測対象であり、その先へ出ないことを別に検査します。

## まずdescribeする

repo rootで次を実行すると、送信bodyのhash/bytes、必要なscenario/profile/phaseだけを表示します。Key、Kubernetes、HTTPへアクセスしません。`CONFIG_FILE`はJSON設定のpathです。describeには空のJSONでも使えます。

```sh
python3 -B tests/e2e/p4/gateway_s0.py --config CONFIG_FILE --case S0-04
```

実行設定は次の形式です。大文字の値とportはplaceholderであり、現在の接続先ではありません。実Pod UID/imageと承認された転送先を照合して置き換えてください。KeyはJSONやargvへ直接書かず、本人所有の0400/0600の専用fileを参照します。

```json
{
  "run_id": "0123456789abcdef0123456789abcdef",
  "gateway_url": "http://127.0.0.1:18080",
  "fixture_url": "http://127.0.0.1:18081",
  "caller_key_file": "PRIVATE_CALLER_KEY_FILE",
  "expected_http_status": 200,
  "request_timeout_seconds": 45,
  "fixture_settle_ms": 2500,
  "gateway": {
    "context": "minikube",
    "namespace": "agent-mcp-e2e-demo",
    "pod": "e2e-ai-gateway-POD_SUFFIX",
    "pod_uid": "POD_UID",
    "container": "CONTAINER_NAME",
    "image": "IMAGE_REFERENCE@sha256:IMAGE_DIGEST"
  },
  "fixture": {
    "run_id": "0123456789abcdef0123456789abcdef",
    "service": "e2e-s0-fixture-0123456789abcdef0123456789abcdef",
    "service_uid": "SERVICE_UID",
    "pod": "e2e-s0-fixture-POD_SUFFIX",
    "pod_uid": "FIXTURE_POD_UID",
    "image": "PII_IMAGE_REFERENCE@sha256:IMAGE_DIGEST"
  },
  "observe": {
    "loki_url": "http://127.0.0.1:18082",
    "tempo_url": "http://127.0.0.1:18083"
  }
}
```

cluster DNSを使う場合、Gateway/PIIは既存の専用Service、fixtureはrun IDを含む専用Serviceだけを許可します。localhostを使う場合は転送先を別途照合してください。Pod UID/imageとready EndpointSliceの照合は、localhost転送先やCP Policyの正しさを証明するものではありません。

## 送信前にfixtureの準備を確認する

fixture Serviceは`e2e-s0-fixture-RUN_ID`というrun固有名にし、入力/出力Sanitizer、模擬Guard、固定Providerの全転送先に同じServiceを指定します。既に名前不存在としてcacheされた共通名を再利用せず、CPが参照する前にService/Podを用意します。PII→fixture→ready EndpointSliceとDNS確認→CP適用/同期→1 variant送信の順に進め、fixtureの120秒枠に収まらない場合は送信せず撤去します。

`fixture`へ実作成したService/PodのUID、同じrun label、固定imageを束縛します。次のcommandはKubernetesの読取と、同じGateway Pod内のOS resolverおよび固定2.3.3 imageのKong DNS libraryで名前を解決します。HTTP/業務POSTは行いません。describeが既定で、実確認には`--execute`が必要です。

```sh
python3 -B tests/e2e/p4/s0_fixture_readiness.py --config CONFIG_FILE --execute
```

Service IPと両resolverの結果、Pod/EndpointのUID・Ready・image・portを照合します。Gatewayの再起動や不一致・欠測は停止し、実Gateway clientもfixture開始POSTより前に再確認します。DNS libraryは独立した短時間プロセスなので、稼働workerのcacheを検査・消去したとは扱いません。起動順序とrun固有名で古い名前の負のcacheを避け、実Gatewayでの結果は別に確認します。

## 固定fixtureとfaultを用意する

次はS0設定レビュー後に使うcommandの形です。`RUN_ID`は設定と同じ32桁hex、`PII_URL`は実PIIの内部HTTP root、`FIXTURE_SCENARIO`と`PROJECTION_PROFILE`はdescribeの出力です。新しいfixtureプロセスで1 variantを確認し、再利用やcounterのresetは行いません。段階横断の送信台帳は別に保持し、fixtureの再起動でrole予算をリセットしないでください。

```sh
python3 -B tests/e2e/p4/s0_fixtures.py --bind 0.0.0.0 --port 8080 --run-id RUN_ID --scenario FIXTURE_SCENARIO --projection-profile PROJECTION_PROFILE --output-kind OUTPUT_KIND --pii-url PII_URL --input-pii-port 8081 --output-pii-port 8082 --max-body 262144
```

fixtureの大きいbody枠はRPC/Guardのenvelope overhead用です。Gatewayの65536-byte制限とは別で、65537-byte拒否をfixtureが代わりに実現しないようにします。入力/出力Sanitizerの`*_error`は実PIIへ送る前に固定503、`*_timeout`は固定遅延後に503を返します。Guard/Providerにも方向別error/timeoutのscenarioがあります。遅延は`--fault-delay-ms`で最大45000ms、受付は120秒、Providerは1回、Guardは2回、PII RPCは各方向1回までです。

timeout variantでは設定に実Policyの`native_timeout_ms`を明示し、fault遅延をその値より長く、client timeoutもnative timeoutより長くしてください。clientは、native timeout付近で遅い503より先に応答したことも確認します。単なる503をtimeout成功として扱いません。遅延後もin-flightや上流の終了が不明なら停止します。取消しは実PII側の処理停止を保証しません。

## 明示的に1 variantを送る

実行範囲の承認とsetupが揃った後だけ`--execute`を付けます。Gateway POSTは最大1回、redirect/retryはありません。開始時にはfixtureへcase開始POSTを1回送り、上流0件の認証負例も含めて再利用を拒否します。scenario・run ID・counterを変更するreset機能はありません。health/evidenceのGETは計3回です。新しいrun/scenario、空のfixture、PII接続設定とPod identityを送信前後に照合します。negative caseの正確なHTTP statusは実契約から設定してください。

```sh
python3 -B tests/e2e/p4/gateway_s0.py --config CONFIG_FILE --case S0-04 --execute
```

| case | 確認するvariant |
|---|---|
| S0-01 | 正常 |
| S0-02-email/phone/marker | 入力の合成PII |
| S0-03-email/phone/marker | 出力の合成PII |
| S0-04 | 先行FAILと同じ混在JSON |
| S0-05-request/response | tool schema/argumentsとtool_calls |
| S0-06 / S0-07 | Guard入力/出力拒否 |
| S0-08 / S0-09 | Sanitizer入力/出力fault |
| S0-10 / S0-11 | Guard入力/出力error |
| S0-12-sanitizer/guard/provider | timeout |
| S0-13-65536/65537 | byte境界 |
| S0-14-missing/wrong | caller key負例 |
| S0-15-guard/provider | 内部段迂回負例 |
| S0-16 | [段階台帳/grant](stage-budget.md)の送信前拒否。固定応答で枠を消費後、実Gateway POST0・下流0を確認 |

reportはbehavior、各観測面、全体coverageを分け、`s0_acceptance`は`NOT_EVALUATED`です。元JSONの非PIIキー・型・値、指定PII除去、段数と順序、回数、caller header/原文metadataを確認します。receiptへpayloadや例外本文を出しません。FAIL/UNCONFIRMEDなら自動で次のvariantへ進みません。

## log/traceの観測を接続する

`observe`があると同じclientが指定Podのstdoutとscoped Loki/Tempo GETを検査します。独立して読取だけを行う場合は、同じrunの開始/終了UTC時刻、`gateway` scope、`sentinels`、Loki/Tempo URLを観測設定へ入れます。任意の過去を広く読む用途には使えません。

```sh
python3 -B tests/e2e/p4/s0_collect_observations.py --config OBSERVATION_CONFIG_FILE --execute
```

stdoutは指定Pod UID/containerの時間窓とbyte上限、Lokiは専用namespace/Podのquery、Tempoはrunのtrace IDだけを読みます。raw dataはメモリ内で検査し、verdict/count/hashだけを出します。Key検査はclientのメモリ内値、単独collectorでは専用`caller_key_file`を使い、JSONにKey literalを入れません。

Lokiはログ本文に加えてラベルを含むJSON応答全体を漏出検査します。Tempoは`batches`または`resourceSpans`内の実spanを調べ、全spanのtrace IDと有効なspan ID、Project属性が一致し、`ai-gateway`または`kong-gateway`のspanがある場合だけ、返ったtraceの相関を確認済みとします。hex/base64のIDと`scopeSpans`/`instrumentationLibrarySpans`を扱い、エラー文や任意属性にrun IDが含まれるだけでは受理しません。宣言されたresource属性の照合であり、送信元の認証や全hop/全sinkの網羅性は別です。診断にはLokiの行数・run ID有無・上限到達、Tempoのspan数・Gateway span数・相関判定だけを残します。

Gateway応答の`X-Kong-Request-Id`は全headerの漏出検査後、32桁小文字hexが1件だけの場合に限り保存します。collectorは同じPod/時間窓内で、既定Kong access形式のPOST path・HTTP status・末尾request IDがすべて一致する行が1件だけなら、stdout/Lokiと当回の要求を関連付けます。run IDの単純な文字列一致との診断を分け、ID欠落・異path/status・重複・任意JSONへの埋込みはこの相関の根拠にしません。これは返却された範囲の相関であり、access/errorの独立した全量収集やログ網羅性を証明しません。

LokiにDockerの`log`・`stream`・`time`のJSON envelopeが残る場合は、3 fieldの一意性・型・stdout/stderr・同じ試行時間窓を確認し、1層だけ復号します。単一stdout行だけをaccess相関へ使い、stderrや任意JSONへの埋込み、再帰的envelope、重複field、複数行、時刻不明/窓外は相関の根拠にしません。不正なenvelopeが混在すれば収集の完全性は未確認です。復号後もラベルとenvelopeを含む元JSON応答全体を漏出検査し、stream別の件数は診断に限ります。これだけで独立access/errorの全量を確認済みにはしません。

未接続のaccess/error log・Konnect analytics、log rotation、export routing、sampling、retentionの未確認をPASSにしません。APIから返った範囲の検査と全sinkの網羅性は別です。欠落や打切りはUNCONFIRMED、漏出はFAILです。実行はcoverageが揃わなければexit2で止まり、実機の全S0受入を発行しません。

## ローカル検証と停止

接続テストのGateway/PIIはtransport unit fixtureです。実2.3.3・実NLP・CP/Kubernetesとの互換性は別に確認します。

```sh
python3 -B -m unittest discover -s tests/e2e/p4 -p 'test_*.py' -v
```

fixtureはforegroundのCtrl-C/SIGTERMで停止します。clientは1 variantで終了します。停止要求だけで遠隔処理の終了や課金回避を保証せず、曖昧な処理は記録して新規送信を止めてください。CP/Kubernetesの無効化・撤去・不存在確認は、承認済みの対象ID/UIDと切戻し手順で別途行います。

標準`demo-repo/v0.1`の既存tests配置とOperator/Kubernetes recipeを維持します。PII source/image/profile、UI/Guideや共有資源のwriterは変更しません。[P4入口](README.md)と[常設preview](live-integration-preview.md)を参照してください。


## ホスト側の独立ログ・US analytics読取

`s0_host_observations.py`はGateway clientと別のホストprocessで実行する任意の読取観測器です。既定はdescribeだけで、`--execute`時も資源・feature gate・ログ設定を変更せず、Gateway/ProviderへPOSTしません。管理PATは既存ホスト環境からkongctlの子processへだけ供給し、Gateway client・fixture・観測JSONへ渡しません。観測器は全S0の受入を発行しません。

```sh
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json --execute
python3 -B tests/e2e/p4/s0_host_observations.py --config /private/tmp/s0-host-observe.json --execute --harness-report /private/tmp/s0-harness-report.json
```

設定には同じrunの`run_id`、`gateway`のPod UID/container/image、`window_start`/`window_end`、`gateway_request_id`、`request_path`、`http_status`、owner-onlyの`caller_key_file`/`hop_key_file`を指定します。`node_reader`には既存Promtailの`namespace=observability`、`container=promtail`、`pod`、`pod_uid`、`daemonset_uid`、`image`を、`analytics`には専用`gateway_id`、当回`node_id`/`config_version`、固定`cli_path`/`cli_sha256`を渡します。値は実行前previewと当回bindingで照合し、JSONへkeyやPAT literalを保存しません。両keyの撤去前、試行から15分以内に読みます。読取窓は最大10分です。

ログは既存read-only mountから、同node・owner・UIDを確認したPromtailで、GatewayのDocker container IDに対応する1ファイルだけを各1MiB未満で読みます。新しいGateway Podであること、restart0、proxy access=/dev/stdout・error=/dev/stderr、前後でrotationなしを確認します。選択窓のDocker envelopeを分けて検査し、accessには同じresponse request ID/path/statusの1件一致、両streamには非空の陽性対照を要求します。欠測、UID/container変化、古いPod、rotation、不正形式、上限到達をPASSにしません。raw本文は返さず、件数/hash/verdictだけを返します。これは選択した現行ファイル・時間窓の観測であり、保持期間や全sinkの網羅性ではありません。

analyticsは固定CLIのowner/mode/hash、US組織、現Pod hostnameに対応するDP nodeの同期/config版を確認し、`https://us.api.konghq.com/v2/metrics`の`llm_usage`を1回だけqueryします。Gateway/nodeで二重filterし、元窓を含む分単位の境界、ai_request_count/total_tokens/cost、最大10groupへ限定します。空・別node・時間窓変更・truncated・warningは未確認です。内部のモデル呼出数を利用者のGateway POST回数と同一視せず、costを実請求と見なしません。返却JSON全体を生存caller/hop key・合成PII・原文metadataについて検査し、環境認証値やraw応答はreportへ含めません。

Kubernetesの`PodLogOptions.stream`は現在の環境では拒否されるため有効化しません。MCPの地域403をUS CLIでの読取成功と混同しません。実機ではUS queryと既存mountの読取能力まで確認済みで、この観測器を当回の生存caller/hop keyと全source bindingで通したS0受入は未実施です。陽性/陰性unit fixtureの成功を実機の全観測面PASSへ繰り上げず、新しい実行範囲のpreviewと本人判断を残します。

`--harness-report`は同run・時間窓・response ID/status・Pod UID/imageを照合して、新しい統合reportへ3観測面を接続します。元のharness report/coverageを保全し、既存のFAILは上書きしません。統合coverageのPASSも独立reviewや全S0受入を代行せず、`s0_acceptance=NOT_EVALUATED`を維持します。describeではharness fileも読みません。

任意の`hop_key_file`をGateway harnessにも指定すると、client応答・stdout・Loki・Tempoの既存検査でも生存hop keyを照合します。keyは検査用メモリだけで扱い、request header/bodyやreportへ追加しません。ホスト観測器では両key fileを必須にし、一方の欠落で収集を開始しません。


## 単独メール・電話番号の言語判定不能を補うS0専用入口

固定PII image `v0.3.1-ja`では、単独メールや電話番号に対するlangdetectの`LangDetectException`をサービスが捕捉し、検出器を呼ばず原文を200で返すことを実Gatewayと同imageで再現した。混在JSONの成功だけではこのケースを保証できない。失敗記録を保全し、期待値や合成入力は変更しない。

`tests/e2e/p4/pii_demo_wsgi.py`は、同imageの実PII appを読み、言語判定不能の場合だけ既に読み込んだ言語へfallbackするS0専用Gunicorn入口である。日本語専用imageでは`ja`になる。マスク処理・regex・NLPモデルを置き換えず、本文も変更しない。言語pipelineが無ければ起動を拒否し、判定成功と別種の例外をhelperが変更しない。これはデモ側の明示的な修復であり、元imageや製品側の修正済み保証ではない。

S0試験Deploymentではこの入口と`pii_language_fallback.py`を専用read-only ConfigMapへ置き、Gunicornへ`--pythonpath /opt/e2e-pii,/app,/app/ai_pii_service pii_demo_wsgi:app`を渡す。image digest・日本語モデル・非root・read-only・資源上限は維持する。新しいConfigMapを含め今回作成した資源だけを撤去する。通常UI/Guideや常設PIIへの適用は含めない。

helperの5単体条件と、同image・network none・UID10001・実Gunicorn HTTPの12条件（単独email/phone/marker、混在/入れ子JSON、非PII保持、400負例）が成功した。実Gatewayでの修復後確認と全S0/独立reviewは別に記録する。Task249は本人の継続指示に従い、合意範囲の通常修正・検証をケースごとの承認待ちへ分割しない。


## tool-onlyと内部段迂回の実機契約

2.3.3のtool-only応答（`content: null`）では、tool_callsの構造は維持されるが出力SanitizerのRPCは0回だった。S0-05の非PII構造保持を常に5段の実行証拠とみなしていたunit Gatewayと期待段数を、観測した4段へ合わせた。reportには出力PII面を「未実行、tool引数のサニタイズ証明なし」と明記し、観測範囲は11面に限定する。12面PASSやtool引数のPII除去を主張しない。clientの全byte漏出検査は残り、tool引数への合成PII混入はFAILになる。通常応答や、RPC実行/FAILが存在するreportからこの面を除外することはできない。

S0-15は内部段のURLだけでなくbodyのmodelも`e2e-s0-guard`または`e2e-s0-provider`へ合わせ、同じ通常callerでACL拒否を確認する。公開用modelのまま送った旧試行は500となり、ACLの期待403と異なるFAILとして保全した。正確なmodelを持つ要求に対する403と下流0件を別に検証する。

## 本文サイズ境界とPIIテキスト上限

S0-13はGateway公開入口のJSON本文サイズ65536/65537 bytesを検査します。日本語PII imageのSudachiには1テキスト49149 bytesの別上限があるため、境界fixtureは各上限内の2メッセージを使います。総body bytesは変えず、Providerで両メッセージの内容とroleを照合します。単一textが65536 bytesまで処理できる保証ではありません。旧単一textのHTTP500（PII RPCは400）は失敗証拠として保持します。

65537-byteはAI Gatewayのbody parserがHTTP400で拒否する契約です。保存済みsourceのparse-request分岐と実機の下流呼出しゼロで照合し、従来ハーネスの期待413を修正しました。400から599までの任意拒否を合格にすることはありません。内部guard/providerへの迂回ケースでは、その内部Model名を指定してACLの403を検査します。
