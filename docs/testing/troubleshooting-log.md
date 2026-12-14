# Troubleshooting Log

想定通りに動かなかったこと・想定と実際のギャップを、判断ポイントかどうかに関わらず漏れなく記録する。
1件＝1エントリ、追記専用。（[Troubleshooting Log Template](https://github.com/picketfence-labs/obsidian-vault/blob/main/06-Templates/Troubleshooting%20Log%20Template.md)、Obsidian Vault管理）

## 2026-12-14: A2Aの送信spanと残る観測条件

UIのA2A送信では明示的なCLIENT spanがなく、Guide taskの親がUI SERVERになっていた。`a2a.request`を開始し、そのcontextで初回送信と取消しのtrace headerを作るよう修正した。spanはstream完了、abort、取消し失敗、generator.returnのすべてで終了し、呼出側contextは保持する。本文・認証値はtraceに追加しない。固定Node22依存image、network=none、source読取専用でUI20テストと型検査が成功。独立source reviewを実施し、image配布・本番sink配送は未実施として区別する。

既存の旧Weather/Insurance MCPへ実executeを行い、固定goldenと一致。モデル送信・資源変更0、一時forwardは停止・port閉鎖済み。過去の成功会話から10件の会計eventをvalidation-run/role/attemptで重複除去し、token×設定単価とLLM spanへの結合を確認した。Gatewayの実費用eventとの結合・relay二重計上除外は未確認。後続読取ではWeather traceが404、Insuranceは14spanを取得できた。保存済みWeather18spanの証拠を維持し、404の原因や保持期間は断定しない。

R03の実本文emitterと処理段階/error契約、R08のGateway・MCP/API実配送、R04のnative cost identityは残る。これらを整えてから、固定版でのモデル往復と停止・新run再開を検証する。旧operatorの313要求/USD10は実装上の旧制限であり、利用者が指定した予算と扱わない。許可済み必要資源の利用と、正確な台帳・未知使用量の保持を両立する。Context7照会はquota超過のため、今回のspan APIは固定依存の型・原文で照合した。

## 2026-09-04 Kong Operatorのimage tag固定（バグ回避策）→ 検証・解消
- **何を期待していたか**: Kong Operatorをインストールし、`DataPlane`をKonnectに接続すれば、
  Konnect UI上でMCP Serverのデプロイ状態（healthy等）が確認できる
- **実際どうだったか**: 特定バージョンのKong Operatorでは、デプロイ自体は成功してもKonnect側で
  MCP Serverの状態確認が取れない不具合があった
- **原因**: Kong Operator側のバグ（詳細不明。社内SE手順書作成時点で既知の問題として、
  回避策のみ共有されていた）
- **対処・回避方法（当時）**: `docker.io/kong/nightly-kong-operator:20260623`にimage tagを
  固定してデプロイすることで回避
- **解消（2026-09-04検証）**: `~/LOCAL_REPO/kong-operator`のローカルclone調査により、当時の
  固定タグのcommit（`fb9ede2af`, 2026-06-20）は、PR
  [#4795](https://github.com/Kong/kong-operator/pull/4795)（"EventGateway / MCPServer: fix
  Server-Side Apply (SSA) permanently failing... including status writes"、2026-07-07マージ、
  `v2.3.0-rc.1`収録）より**前**のコミットであることが判明。つまり固定タグ自体が症状の原因に
  一致するバグを含んでいた可能性が高い。もっとも、稼働中のOperator Podを再起動すると
  （SSAの型コンバータがプロセス起動時に再構築されるため）症状が一時的に解消する経緯が
  changelogに明記されており、本セッションでの検証開始時（前段のPod再起動）でも実際に
  アップグレード前の時点でKonnect UI上は既に"Healthy"と表示されていた（ベースライン確認）。
  そのうえで、SSA修正を含み・かつ2026-08-11のMCPServer/MCPServerDataPlane CRD分割
  （無関係な破壊的変更）より前を狙う予定だったが、利用者の判断で最新nightly
  `docker.io/kong/nightly-kong-operator:20260904`（+ Helm chart `kong-operator`を`1.3.0`→
  `1.4.0`）へアップグレード。アップグレード後もKonnect UI上のstatusは"Healthy"のまま、
  既存の`MCPServer`（`test-30f18e2a`、Konnect名`world-monthly-temperature`）もCRD分割後の
  新チャートで`PROGRAMMED: True`を維持し、回帰無し。**結論: 解消（新タグへの置き換えを決定。
  詳細: [ADR-0005](../development/decisions/0005-kong-operator-image-tag-upgrade.md)）**
- **コスト**: 調査・検証で約1時間（ローカルgit clone調査＋実機アップグレード＋Konnect UI確認）

## 2026-09-04 Helm `--set` の数値型誤変換によるimage tag破損（本件の調査中に発生）
- **何を期待していたか**: `helm upgrade --set image.tag=20260904 ...`で、Kong Operatorの
  imageタグが`docker.io/kong/nightly-kong-operator:20260904`になる
- **実際どうだったか**: 生成されたイメージ参照が
  `docker.io/kong/nightly-kong-operator:%!s(int64=20260904)`という壊れた文字列になり、
  Podが`InvalidImageName`でCrashLoopした。さらに`--wait`がPodの起動待ちを続けた結果、
  一見無関係な`Error: UPGRADE FAILED: client rate limiter Wait returned an error: context
  deadline exceeded`というエラーで複数回（revision 2〜5）失敗し、CRD数やAPI serverの
  レート制限が原因であるかのように見えた（実際はPodが永久に起動しないため`--wait`の
  ポーリングがタイムアウトしていただけ）
- **原因**: Helmの`--set`は値が数値に見える文字列（`"20260904"`等）を自動的にint64として
  解釈する既知の仕様。シェル側でクオートしても`--set`の値解析には影響しない
- **対処・回避方法**: `--set-string image.tag=20260904`を使うことで解決。数値に見えるタグ・
  バージョン文字列をHelmの`--set`で渡す際は常に`--set-string`を使うべき
- **コスト**: 誤ったエラーメッセージに引かれて原因調査に約15分

## 2026-09-04 mock-api/openapi.jsonのローカル検証URLとdescriptionの不整合
- **何を期待していたか**: `mock-api/openapi.json`の`servers[1]`（ローカル検証用エントリ）の
  URLとdescriptionが一致していること
- **実際どうだったか**: URLは`http://localhost/mock-api`（Kong DP経由を想定した値）に
  変更されていたが、descriptionは旧方式（`kubectl port-forward svc/mock-api 8088:80`）の
  説明文のままだった
- **原因**: `minikube tunnel`経由のKong DP到達方式へ切り替える途中の変更で、URLのみ更新し
  descriptionの更新が漏れたと推測（未commit差分の状態で発覚）
- **対処・回避方法**: descriptionを新方式（`minikube tunnel`経由、KongRoute `/mock-api`）の
  説明に修正。合わせて`docs/testing/setup/local-runtime/README.md`に該当手順を追記した（コミット`b5ca6bf`）
- **コスト**: 精査に要した時間のみ。実害（誤ったURLでの検証実施等）は無かった

## 2026-09-04 .claude/settings.jsonへの壊れた許可エントリの混入
- **何を期待していたか**: `.claude/settings.json`の`permissions.allow`エントリが、いずれも
  有効な`Bash(<pattern>)`構文であること
- **実際どうだったか**: `"Bash(git commit -q -m ' *)"`という、引用符が浮いた不正な構文の
  エントリが混入していた
- **原因**: `git commit -q -m '...'`実行時に、コミットメッセージ中の引用符の扱いにより
  誤ったパターンとして自動記録されたと推測（未確認）
- **対処・回避方法**: 該当エントリを削除（コミット`b5ca6bf`）
- **コスト**: 軽微

## 2026-09-04 社内SE手順書とKonnect UI経由で実際に稼働している値の不一致（DataPlane）
- **何を期待していたか**: 社内SE手順書（`Kong Operator Context Mesh - SE's.md`）の
  `DataPlane`定義（`kong/kong-gateway:3.14`、`replicas: 3`）をそのまま
  `deploy/kong-operator/`へ移植すれば、現在稼働中の構成と一致する
- **実際どうだったか**: `kubectl get dataplane dataplane -o yaml`で確認した実際の稼働値は
  `kong/kong-gateway:3.15`、`replicas: 1`だった。手順書作成後にKonnect UI側の操作
  （MCP Server作成時のControl Plane再設定等）で変更された可能性があるが、いつ・誰が
  変えたかは追跡できなかった
- **原因**: 不明（手順書とUI操作履歴の間に記録されないドリフトがあった）
- **対処・回避方法**: 再現性を優先し、`deploy/kong-operator/`のマニフェストは手順書の値ではなく
  **実機で確認した稼働中の値**を採用した。今後手順書側の値と食い違う変更をUIから行った場合、
  本リポジトリのマニフェストへ書き戻すのを忘れないこと
- **コスト**: 軽微（`kubectl get -o yaml`での確認のみ）

## 2026-09-04 デモと無関係なファイルの混入（current.yaml, kong-ns.json）
- **何を期待していたか**: 作業ディレクトリのuntrackedファイルは、本デモに関連するもののみ
- **実際どうだったか**: `current.yaml`（Kafka関連の別プロジェクトのdecK設定と推測）、
  `kong-ns.json`（Kubernetes namespace削除処理のデバッグダンプ）という、本デモと無関係な
  ファイルが2件残っていた
- **原因**: 不明（別プロジェクトの作業や`kubectl`デバッグ操作の出力リダイレクトがこの
  ディレクトリに誤って残ったものと推測）
- **対処・回避方法**: 削除（コミット`b5ca6bf`に含む前にrm）
- **コスト**: 軽微

## 2026-09-04 `minikube tunnel`がエージェントの非対話シェルから起動不可（sudo要求）
- **何を期待していたか**: `minikube tunnel`をバックグラウンドで起動し、mock-apiのKong DP経由
  到達性を自動検証できる
- **実際どうだったか**: `dataplane-ingress-dataplane-*`（LoadBalancer）が80/443番ポートを
  要求するため、`minikube tunnel`は起動時に対話的な`sudo`パスワード入力を要求する。
  非対話バックグラウンドシェルからは入力できずプロセスが無限に待機状態になった
  （パスワードなしsudoも不可）
- **原因**: LoadBalancer Serviceが特権ポート（80/443）を使う構成のため、`minikube tunnel`が
  内部で`sudo`を呼ぶ仕様
- **対処・回避方法**: 待機中のプロセスをkillし、利用者本人にターミナルで直接
  `minikube tunnel`を実行してもらい、常駐させた状態で疎通確認（`curl`）を行った。
  起動後は`curl http://localhost/mock-api/health`等がKong経由（`X-Kong-Upstream-Latency`
  ヘッダーで確認）で200を返すことを確認済み
- **コスト**: 軽微（利用者への依頼1往復のみ）

## 2026-09-04 `docs/testing/setup/local-runtime/README.md`のKong DP Service検索コマンドのラベルセレクタが実在しない
- **何を期待していたか**: `kubectl get svc -n default -l gateway-operator.konghq.com/dataplane-name
  -o wide`でKong DPのLoadBalancer Service（`dataplane-ingress-dataplane-*`）が見つかる
- **実際どうだったか**: `No resources found`。Chat UI用にMCP_SERVER_URLへ埋める内部Service名を
  確認しようとして気づいた
- **原因**: 実際にServiceへ付与されているラベルは`gateway-operator.konghq.com/dataplane-name`
  ではなく`app=dataplane`と`gateway-operator.konghq.com/dataplane-service-type=ingress`
  （`kubectl get svc ... -o jsonpath='{.metadata.labels}'`で確認）。以前このコマンドを
  ドキュメント化した際に未検証のまま記載したと推測
- **対処・回避方法**: `docs/testing/setup/local-runtime/README.md`内の2箇所（mock-apiのKong DP到達確認手順・Chat UIの
  MCP_SERVER_URL確認手順）を`-l app=dataplane,gateway-operator.konghq.com/dataplane-service-type=ingress`
  に修正
- **コスト**: 軽微（`kubectl get svc -o wide`で全件確認して気づいた）

## 2026-09-04 MCP Server実体（app.py）はこのリポジトリから変更できない（ログ基盤設計の前提修正）
- **何を期待していたか**: ログ基盤（要件6）で「AI/MCP評価特化型」を実現するにあたり、
  MCP Server側にもtool呼び出し回数・レスポンスペイロードサイズを構造化ログとして
  出力する計装を追加できる想定だった
- **実際どうだったか**: MCP Serverの実体（`app.py`）はKonnect Control Planeが
  `oas-to-python`で生成し、Podの`init-container`が起動時に`/code`エンドポイントから
  取得する構成（[CODE_MODE.md](../development/history/CODE_MODE.md)参照）。**このリポジトリのコードとして
  存在せず、デプロイのたびにControl Planeから再取得される**ため、計装のための改修を
  このリポジトリ側から加える手段が無いと判明
- **原因**: ログ基盤の設計検討を始めた時点で、MCP Server側のコード管理主体
  （Control Plane生成 vs リポジトリ管理）を再確認していなかった
- **対処・回避方法**: 計装は自分たちで書いているコード（chat-uiの`onEnd`）に限定し、
  MCP Server側は追加計装なしで既存の非構造化ログ（Code Mode生成コード・`call_tool`結果を
  含む、実機確認済みで情報量は十分）をそのままLokiに収集する方針に転換。詳細:
  [ADR-0006](../development/decisions/0006-log-observability-stack.md)
- **コスト**: 軽微（アーキテクチャドキュメントの再確認のみ。実装前の判明のため手戻りは無し）

## 2026-09-05 Next.js `basePath`設定で見落としやすい2箇所（chat-uiのKong route化）
- **何を期待していたか**: chat-uiをKong DP経由（`/chat-ui`パスプレフィックス）で公開する際、
  `next.config.js`に`basePath: '/chat-ui'`を設定すれば、アプリ内の全リクエスト・
  アセット参照が自動的にプレフィックス込みで解決されると想定していた
- **実際どうだったか**: 2箇所で想定外の挙動があった。
  1. `@ai-sdk/react`の`useChat()`がデフォルトで叩く`/api/chat`は、`next/link`と違い
     `basePath`が自動付与されない（クライアント側の素の`fetch()`呼び出しのため）。
     修正せずデプロイした場合、チャット送信がbasePath無しの`/api/chat`（404）を叩き失敗する
  2. `basePath`設定後、アプリのルートは`/`ではなく`/chat-ui`になる（`/`は404を返す）。
     そのため`deploy/chat-ui/chat-ui.yaml`の`readinessProbe`/`livenessProbe`
     （`path: /`、コンテナポート3000に直接アクセス）がKong経由か否かに関わらず
     常に失敗するようになる（`kubectl rollout status`がタイムアウトして気づいた）
- **原因**: Next.js公式ドキュメント（`basePath.md`）に、`next/link`によるリンクのみ
  自動プレフィックスされる旨は明記されているが、`fetch()`や外部からのヘルスチェック
  パスまでは対象外という点は事前に見落としていた
- **対処・回避方法**: (1) `useChat({ transport: new DefaultChatTransport({ api:
  '/chat-ui/api/chat' }) })`でAPIパスを明示。(2) readinessProbe/livenessProbeの
  `path`を`/chat-ui`に変更。いずれも`next.config.js`の`basePath`値と手動で
  同期させる必要がある点をコード中にコメントで明記した
- **コスト**: 軽微（`kubectl rollout status`のタイムアウトで(2)に気づくまで数分）

## 2026-09-05 Helmのネストしたsubchartで`.`を含む値キー（`grafana.ini`）を`--set`指定する際のエスケープ
- **何を期待していたか**: `grafana/loki-stack`（親chart）配下の`grafana`（`grafana/grafana`を
  aliasしたsubchart）に対し、Grafana自体のサブパス公開設定（`server.root_url`/
  `server.serve_from_sub_path`）を`--set grafana.grafana.ini.server.root_url=...`のような
  素直なドット区切りで`helm upgrade --set`指定できると想定していた
- **実際どうだったか**: 上記の書き方では値が正しく`grafana.ini`ConfigMapへ反映されなかった
  （`helm show values grafana/grafana`で確認すると、値キー自体が文字通り`grafana.ini`という
  ドットを含む1つのキー名になっており、単純なドット区切りのネストとは解釈が異なる）
- **原因**: Helmの`--set`はドットをネストの区切り文字として解釈するため、キー名自体に
  ドットを含む場合（`grafana.ini`）は区切り文字と衝突する
- **対処・回避方法**: `--set grafana."grafana\.ini".server.root_url=...`のように、ドットを
  含むキー部分をダブルクオート＋バックスラッシュエスケープで囲むことで正しく反映される。
  適用前に`helm upgrade --dry-run`でレンダリング結果の`ConfigMap`を確認して検証した
  （[deploy/observability/README.md](setup/observability/README.md)参照）
- **コスト**: 軽微（`helm show values`での構造確認と`--dry-run`検証で解決、約10分）

## 2026-09-05 macOS BSD `date -j -f`で末尾"Z"付き日時文字列がUTCではなくローカルタイムゾーンとして解釈される
- **何を期待していたか**: `date -j -f "%Y-%m-%dT%H:%M:%SZ" "2026-09-05T01:44:35Z" +%s`のように
  末尾に`Z`（UTC/Zuluを示す慣用表記）を含むフォーマット文字列を渡せば、UTCとしてパースされ
  正しいepoch秒が得られると想定していた
- **実際どうだったか**: macOS純正の`date`（BSD date）は`-f`のフォーマット文字列中の`Z`を
  単なるリテラル文字としてマッチさせるだけで、タイムゾーン指定としては扱わない。結果、
  ローカルタイムゾーン（JST, UTC+9）としてパースされ、算出したepoch秒が実際より9時間
  先の値になった。これによりLoki（`/loki/api/v1/query_range`）へのログ抽出クエリの
  `start`/`end`が実際のログ発生時刻の9時間先を指してしまい、該当ログが0件ヒットになった
- **原因**: GNU dateと異なり、BSD dateの`-f`はフォーマット文字列中の`Z`をタイムゾーン指定子
  として特別扱いしない。`-u`フラグを明示しない限り常にローカルタイムゾーンでパースされる
- **対処・回避方法**: `date -j -u -f "%Y-%m-%dT%H:%M:%SZ" ...`のように`-u`を明示することで
  UTCとして正しくパースされることを確認し、以降のログ抽出はすべて`-u`付きで実施した
- **コスト**: 中程度（Lokiクエリが0件を返す原因調査に約15〜20分）

## 2026-09-05 mcp-serverコンテナ標準出力のブロックバッファリングによる`Result:`ログの遅延フラッシュ
- **何を期待していたか**: TEST.md用にChat UIの各デモクエリを実行した直後、
  `kubectl logs deploy/mcpserver-test-<id>`で該当リクエストのCode Mode生成コードと、
  その実行結果（`Result: ...`）が両方とも確認できると想定していた
- **実際どうだったか**: あるリクエストの**ターン内最後の**`execute`呼び出しについては、
  クライアント（Chat UI）への応答が正常に返ってきているにもかかわらず、その`Result:`行が
  `kubectl logs`に一切現れないことが複数回発生した。ログを取得し直しても変化がなく、
  該当リクエストが完了して数分経っても現れなかったが、**次の別リクエストをmcp-serverに
  送信した直後**に、既に完了していたはずの前リクエストの`Result:`行が遅れて出現した
- **原因**: mcp-serverプロセスの標準出力がTTY非接続時のPythonデフォルトである
  ブロックバッファリングになっており、ターン内最後の`print()`はバッファが一定量埋まるか
  次の書き込みが発生するまでコンテナのログストリームにフラッシュされない
- **対処・回避方法**: 該当リクエストの直後に軽量なダミークエリ（例:「こんにちは」）を
  Chat UIへ送信し、mcp-serverへの追加書き込みを発生させることで、保留中のログを
  強制的にフラッシュさせて回収した。ログのタイムスタンプは実際の実行時刻ではなく
  フラッシュされたタイミングを示す点に注意が必要（mock-api側の実呼び出し時刻と
  突き合わせて実行時刻を特定した。詳細: [TEST.md](scenarios/TEST_WORLD_WEATHER.md)「検証方法メモ」）
- **コスト**: 中程度（原因特定・回避策の確立に約20〜30分）

## 2026-09-05 Chat UIがブラウザリロードをまたいで会話コンテキストを保持しており、直前のテストの内容を誤って再利用することがある
- **何を期待していたか**: TEST.md用の各テストケースを、ブラウザで`http://localhost/chat-ui`へ
  都度navigateし直してから新しいクエリを送信すれば、Chat UIの表示上は新規会話に見える通り、
  サーバー側（LLMに渡る会話コンテキスト）も独立した1ターンとして扱われると想定していた
- **実際どうだったか**: 複数のテストケースで、新しいクエリを送った直後の**最初の**`execute`
  呼び出しが、直前に実行した**別のテストケース**の月・集計ロジックをそのまま（またはほぼ
  そのまま）再利用したコードを生成し、誤った回答候補を一瞬導出する挙動が繰り返し観測された
  （例: 8月クエリの1回目の`execute`が3月クエリのコード・結果をそのまま返す）。いずれも
  その後の`execute`で自己修正し、UIに表示される最終回答自体は正しかった
- **原因**: 未特定。ブラウザリロードによってフロントエンドの表示（メッセージ履歴）は
  リセットされるが、サーバー側でセッションCookie等により会話コンテキストが保持されて
  いる可能性がある（chat-uiの実装未調査。本セッションでは深追いせず）
- **対処・回避方法**: TEST.mdのログ抽出では、各テストケースの**入力内容と実際に整合する**
  コードブロックのみを実ログから選別して掲載し、無関係な再利用ブロックは除外した
  （詳細: [TEST.md](scenarios/TEST_WORLD_WEATHER.md)「検証方法メモ」）。今後同様の検証を行う場合、真に独立した
  会話履歴で試したい場合はブラウザのシークレットウィンドウ等でCookieを分離することを推奨
- **コスト**: 中程度（複数テストケースで同様の挙動が再現し、正しいログの選別に都度時間を要した）

## 2026-09-05 並行して進んでいた2つのPRがINSTRUCTIONS.mdに独立して重複・矛盾するセクションを追加
- **何を期待していたか**: 本ブランチ（`docs/instructions-chat-ui-screenshot`）の作業中に
  `main`へ他のPRがマージされても、`git merge origin/main`で機械的にマージできると
  想定していた
- **実際どうだったか**: `main`側で先にマージされたPR #9（Chat UIスクリーンショット追加）が、
  本ブランチの最初のコミットと**同じ目的の変更**をINSTRUCTIONS.mdへ独立に追加していたが、
  挿入位置が異なっていた（本ブランチは既存の「§3」を直接拡張、PR #9は新規「§3.5」として
  追加）。さらにPR #10（chat-uiのKong route化）がマージされた後も、PR #9由来の「§3.5」は
  port-forward前提の旧手順のまま取り残されており、実装（PR #10）とドキュメント（§3.5）が
  矛盾した状態でmainに存在していた。本ブランチの§3（Kong route前提に更新済み）とマージした
  際、この重複箇所でコンフリクトが発生した
- **原因**: 同じINSTRUCTIONS.md更新作業が、本ブランチと（気づかないまま）別途mainへ直接／
  別ブランチ経由でマージされる形で並行して行われたため。作業開始前に`main`の最新状態や
  他の進行中PRの有無を確認していなかった
- **対処・回避方法**: マージ後、実装（Kong route）と矛盾するPR #9由来の「§3.5」を削除し、
  内容が最新かつ実装と整合する本ブランチの「§3」に一本化。`gh pr view --json mergeable`で
  `MERGEABLE`/`CLEAN`になったことを確認してからpushした
- **コスト**: 軽微（コンフリクト自体の解消は数分。ただし今後同種のドキュメント作業を
  始める前に`git fetch && git log main..origin/main`等で他の並行作業の有無を確認する
  ひと手間を怠らないこと）

## 2026-09-08 Grafana 10.3で`server.domain`未設定のためLokiクエリが`origin not allowed`で失敗

- **何を期待していたか**: [deploy/observability/README.md](setup/observability/README.md)
  の手順（`server.root_url`/`serve_from_sub_path`のみ設定）でGrafanaをデプロイし、
  ブラウザから`http://localhost/grafana`のExploreでLokiクエリ（例:
  `{namespace="demo", app="mock-api"} |= "GET /temperatures"`）を実行すれば、
  mock-api・mcp-serverのログが検索できると想定していた
- **実際どうだったか**: Explore上でクエリを実行すると`Query error / origin not allowed`
  が返り、ログを一切参照できなかった。`curl`で`/grafana/api/ds/query`に直接POSTしても
  同じ`origin not allowed`（HTTP 403）を再現
- **原因**: 既存手順の`helm upgrade --set`では`server.root_url`に
  `%(protocol)s://%(domain)s/grafana/`というテンプレートを使っていたが、`server.domain`
  自体を明示的に設定していなかったため、Grafanaのデフォルト（空文字）のまま解決され、
  実質的に不正な`root_url`になっていた。Grafana 10.3で導入されたOrigin検証
  （CSRF対策、`/api/ds/query`等のstate-changingリクエストが対象）が、ブラウザの
  `Origin: http://localhost`ヘッダーを信頼済みオリジンと照合できず拒否していた
- **対処・回避方法**: `helm upgrade`に
  `--set grafana."grafana\.ini".server.domain="localhost"`と
  `--set grafana."grafana\.ini".security.csrf_trusted_origins="localhost"`を追加して
  再デプロイ。`curl`で`/grafana/api/ds/query`に対し実際のLoki検索クエリを投げ、
  200 OKで該当ログ（`GET /temperatures?city_id=...&month=8`等）が返ることを確認した。
  手順を[deploy/observability/README.md](setup/observability/README.md)へ反映済み
- **コスト**: 中程度（Grafana設定APIでの`root_url`解決状況の確認、CSRF/Origin検証の
  仕組みの切り分けに30分程度）

## 2026-09-09 Grafana Exploreでの実操作にログイン・UI操作上の追加の躓きが判明（利用者フィードバック）

- **何を期待していたか**: 上記のOrigin検証修正で`origin not allowed`が解消すれば、
  利用者が`http://localhost/grafana`でログインし、Exploreの入力欄にLogQLをそのまま
  貼り付けて実行できると想定していた
- **実際どうだったか**: 利用者から「Lokiでの確認に苦戦した」とフィードバックがあり、
  再現・切り分けたところ、Origin検証以外にも以下2点が実際の操作を妨げていた
  1. **ログイン自体が手間**: `admin`ユーザーのパスワードをmanifestから取得する手順が
     必要で、デモの検証作業としては過剰なステップだった
  2. **Explore初期状態は`Builder`モード**: LogQLを直接貼り付けるテキスト欄が無く、
     ラベルをドロップダウンで選択するGUI（Builder）が初期表示される。右上の
     `Builder`/`Code`トグルで明示的に`Code`へ切り替えないと、ドキュメント記載の
     LogQLをそのまま実行できない（既存の[deploy/observability/README.md](setup/observability/README.md)・
     [INSTRUCTIONS.md](INSTRUCTIONS.md)双方にこの手順が欠けていた）
  3. （副次的に発見、実害なし）一部のLogQL（`|=`によるライン文字列フィルタを含むもの）
     で、結果本体（「Logs」パネル）は正常に返るにもかかわらず、Grafanaが自動生成する
     「Logs volume」ヒストグラム用の補助クエリだけが`parse error ... unexpected
     IDENTIFIER`で失敗し、紛らわしい赤いエラーバナーが表示される（Loki/Grafana側の
     volume集計クエリ生成ロジックの問題と推測。本体の検索結果には影響しないことを
     ネットワークリクエストのレスポンスボディで確認済み）
- **原因**: (1)(2)はデプロイ手順のUX検証がAPI経由の疎通確認（curl）どまりで、
  実際に人間が正規のGrafana UI操作フロー（ログイン→Explore→Builder/Code切り替え）を
  一通りたどっていなかったため見落とした
- **対処・回避方法**:
  1. `auth.anonymous.enabled=true` + `org_role=Admin` + `auth.disable_login_form=true`を
     `helm upgrade --set`に追加し、ログイン不要でAdmin権限アクセスできるようにした
     （デモ用ローカルMinikube限定、`minikube tunnel`経由でMac以外からは到達不可のため許容）
  2. [deploy/observability/README.md](setup/observability/README.md)・
     [INSTRUCTIONS.md](INSTRUCTIONS.md)の両方に「`Code`モードへの切り替えが必要」
     「既定の時刻レンジ（Last 1 hour）に注意」「Logs volumeパネルのエラーは無視してよい」
     を明記した
- **コスト**: 中程度（Playwrightで実際のExplore操作を再現し原因切り分けに30分程度）


## 2026-12-06: Provider canaryでTTL差分停止と認証401

専用5CREATE後のkongctl 1.30.0再planが、Credentialの残TTL減少とAPI非返却managed_byをDELETE＋CREATEとして返し、補助処理が送信前停止した。停止時にcallerキーを破棄したため、本人の具体preview承認後に同一Consumer/TTL1800秒のCredentialだけ再発行。TTL/metadata差分は分類して適用せず、一度だけprobeを実行した。

3 POSTはすべて401。キーなし/誤キーは期待どおりだが、正しいcallerキー付き通常要求も401で、Gemini本文/tool/usageを取得できなかった。GatewayとKongAIのどちらが拒否したかは既存ログだけでは未確定。追加送信なし、請求額不明。通常のdelete planはCredentialを省略して4件だったため、CLI生成の正確なCredential DELETEと合成し全作成IDを照合、元Credential1件と現存5件を撤去。CP/既存Provider/Vault/Store/Guideは保持した。

次はcaller認証・反映遅延・KongAI認証の層を特定し、必要な追加試行をpreviewする。自己検証の結果であり独立review/全体受入ではない。instructionや権限の新たな問題はない。補助処理のTTLガードと一時callerの寿命管理に不足があった。[条件と詳細](p4/provider-probe.md)、[結果JSON](evidence/p4-2026-12-04/provider-probe-result-20261206.json)。


## 2026-12-06: 同じ認証宣言でProvider canary再実行成功

本人が401切分け・認証修正・再実行を事前承認。同じ専用5CREATEと既存KongAIキーを維持し、CP→DPの待機を前回8秒から30秒以上へ延長すると、正例200・tool往復200×2・負例401×2が成功した。累計8 POSTで終了、入力127/出力233tokens、設定単価換算US$0.000969、実請求は未照合。Credential差替え時の反映競合が有力候補だが、初回401本文/同期時刻が無く根本原因は未確定。認証値/CLIの不具合を実証したとしない。

試験手順を既定30秒待ち・秘密非出力の401分類・caller送出/上流latency・累計上限・段階実行へ修正。7 local fixtureとCI登録で正常/上限/模擬secret含有401の非保存を確認した。固定秒数は同期完了保証ではなく、失敗は分類して停止する。公式CLIは模擬APIのlocalhostをtrusted domain条件で拒否したため、そこは迂回せず、公開ソースと実Canaryで契約を検証した。

当該5IDと一時転送は撤去し既存一覧一致。既存認証4件/secret2件のplan0、DP同UID/世代/Ready、通常UI/Grafana GET200。自己検証であり独立review/全体受入ではない。残りは原401の確定、実請求・保護/全hop・Agent/UI結合。[実測と制約](p4/provider-probe.md)、[再実行JSON](evidence/p4-2026-12-04/provider-probe-retry-20261206.json)。


## 2026-12-10: S0 input Sanitizer could not resolve a newly started fixture

A single synthetic S0-01 request on AI Gateway 2.3.3 returned 500 before PII/Guard/Provider calls because the input Sanitizer could not resolve the fixture Service name. CP creation had accepted omitted optional target costs. The exact resolver/cache/Service timing cause remains unconfirmed. The trial resources were removed and the original Gateway retained; raw logs, tenant IDs, and credentials stay outside the repository.

Use a run-specific fixture Service before CP configuration refers to it, then verify the Service/Pod/ready EndpointSlice and OS/default Kong DNS resolution in the same Gateway Pod. The client now stops before any fixture-start or business POST if that gate is unconfirmed. The library check runs in a separate process and does not inspect or clear active worker caches. Ten new unit controls and all 54 P4 Python tests pass; the revised real Gateway path and full S0/coverage acceptance remain untested. Existing dirty work, including deferred Search changes, is preserved. See [the S0 harness](p4/s0-harness.md).


## 2026-12-10: S0 Loki相関がDocker envelopeで未確認になる

- **期待と観測**: r2の合成POST1回はHTTP200、stdout request ID相関1件・Gateway native span10件だったが、Lokiの6行は相関0でharness exit2となった。全S0受入は保留した。
- **原因と確認**: 同じPod・09:22:44.927436–09:22:50.655076 UTCだけを後続GETで照合。全6行がDocker JSON envelope、stdout/stderrを含み、内側には同じrequest ID/path/statusのaccess行1件が存在した。collectorが包まれた文字列全体へ既定access正規表現を適用していた。後続読取は相関の狭い証拠であり、削除済みcaller keyの全漏出検査や当初のcoverage判定を遡及的にPASSへ変更しない。raw本文は保存/表示していない。
- **修正**: 共有Promtailを変えず、collectorで厳格なDocker envelopeを1層だけ復号する。重複/未知field、stream/type/time不正、窓外/複数行、stderrによるaccess相関を拒否し、元の応答全体の漏出検査と独立access/error・analyticsの未確認を維持する。plain形式も維持する。
- **検証と境界**: Docker正常、異常envelope、plainとの重複、stderr偽装、不正行混在、envelope内漏出、任意JSON/再帰包み込みの7回帰を追加した。実装者の確認であり独立reviewではない。追加Gateway POST/配備/共有観測設定変更0、実Provider/Lakera0、live disarmed。既存dirty差分は保持し、今回の追記だけを保存対象とする。追加の実機試行は別の具体範囲の本人判断後。
- **指針・権限の摩擦**: 特になし。


## 2026-12-10: S0の独立access/errorとUS analyticsの読取元を具体化

- **観測**: MCPは同じhashi-sandbox組織の取得200、専用Gateway地域アクセス403。Kubernetesのmerged logsは取得できるが、PodLogOptions.streamはAll/Stdout/StderrともForbidden: may not be specifiedで拒否された。
- **解決した読取経路**: Kong公式platform-apiのAnalytics v2仕様を確認し、既存CLIでUS /v2/metricsへr2の1分窓・専用Gatewayをquery。DP node一致のai_request_count5/total_tokens45/cost0を得た。内部モデル呼出数を利用者のPOST数/実請求に読み替えない。既存Promtailのread-only mountでも、同node・Pod UID・Docker container IDで束縛した1ファイルを読めた。raw本文は保存/表示せず、feature gate/共有Promtail/権限は変更していない。
- **実装**: Gateway clientと別processの任意ホスト観測器を追加。既定describe、現行run時間窓、生存caller key、fresh Pod/owner/mount/ID、rotationなし、上限と両stream陽性対照を要求する。US queryはCLI pin/同期node/config版/二重filter/正確な返却窓を照合し、欠測やdriftは未確認、漏出はFAIL。管理PATを観測JSONやGateway clientへ渡さない。
- **受入境界**: unit fixtureと既存経路の読取能力を、当回の全S0受入へ繰り上げない。既存r2のcoverage/exit2を保持し、追加の実Gateway POST/配備は新previewと本人判断後。実装者reviewであり独立reviewではない。
- **指針・権限の摩擦**: Context7月次quota超過と旧API資料URLの404は公式仕様repoで補完した。その他の改善提案は特になし。


## 2026-12-10: S0観測で生存hop keyも漏出検査する

ホスト観測器の接続reviewで、caller keyだけでなく新しい内部hop keyも検査対象に含める必要を確認した。ホスト観測器では両owner-only fileを必須にし、Gateway harnessにも任意のhop_key_fileを追加してclient/stdout/Loki/Tempoの検査メモリへだけ渡す。request header/body/reportへは追加しない。hop keyのclient応答・node log・analytics漏出の負例を追加し、欠測をPASSへ繰り上げない。追加業務POST/配備/認証・共有設定変更0、当回実機受入は新previewと本人判断後に残す。


## 2026-12-10: S0単独PIIが言語判定不能で原文のまま通過する

- **実測**: S0-02-emailはHTTP200だったが、PII出力に単独メールが残り、模擬Guard・固定Providerでも漏出を検出した。FAILとして列を止め、試験CP16/K8s6/key/forwardを撤去しGatewayを復帰した。実Provider/Lakera送信は0。
- **原因**: 固定PII imageのserver.pyは言語判定の例外で原文をsanitized_textとして返していた。同image/network noneで単独メール・電話番号のLangDetectExceptionと未マスク200を再現した。混在JSON・markerは別挙動だった。
- **修復候補と検証**: S0専用Gunicorn入口で、同例外だけを読み込み済み言語へfallbackする。実PIIのマスク処理、本文、regex、モデルを置き換えない。helper5条件、同image/UID10001/read-only/2GiB/実HTTP12条件が成功した。元FAILは保全し、修復後Gatewayと全S0は別判定にする。詳細は[S0 harness](p4/s0-harness.md)。
- **補助処理**: 初回の継続用Service生成ファイル名に旧run IDが残りPOST前停止した。内容だけでなくファイル名も置換するよう修正し、当回の部分作成4K8s資源と2envを切り戻してから新runへ進めた。
- **指針・権限の摩擦**: 本人の「操作不要なら停止せず続行」「判断に迷ったら呼ぶ」に従い、小工程で正常終了して作業を止めない。Context7は月次quota超過のため固定image内の同版sourceと実HTTPで確認した。


## 2026-12-10: tool-onlyの未実行PII面と内部段modelの不整合

S0-05はclientのtool構造/非PII値が一致したが、2.3.3のcontent:null応答で出力Sanitizer RPC0回となり、unit Gatewayが仮定した5段に一致しなかった。実4段に合わせて、非PII構造保持の11観測面と未実行の出力PII面を明示する。tool引数のPII除去を証明したとはしない。client全体の漏出検査、PII混入負例、RPC実行/FAILを除外できないmerge対照を維持する。

S0-15-guardは内部URLに公開modelを送る入力不整合で500だった。内部modelへ直し、同じ通常callerの403/下流0を新runで確認する。元FAILは削除しない。各試行後のCP/Kubernetes/key/forward撤去とGateway復帰はPASS。通常callerの実装不具合やACL成功と誤分類しない。


## 2026-12-11 — S0本文境界のPII制約とHTTP期待値の修正

S0-13の65536-byte要求はGatewayでHTTP500となり、実PII RPCが400、Provider/Guard呼出し0だった。固定PII imageをnetwork none/UID10001/read-onlyで再現すると、Sudachiが1テキスト49149 bytesを超える65415-byte入力を拒否した。tokenを空白で分割しても同じ400であり、単一token長の問題とは区別した。約32KiBの2テキストは実PIIのHTTP200と内容保持に成功した。

Gatewayの総body上限とPII単一text上限を分離し、S0-13は同じ65536/65537 bytesを2メッセージで生成する。観測projectionは2番目以降の内容/roleも含め、改変・role変更・欠落を負例にした。65537-byteは保存済みparse-request分岐の厳密なHTTP400と実機の下流0に照合し、ハーネスの誤った期待413を修正した。実Provider/Lakera送信0、公開入口65536-byte制限とPII image/モデル/マスク処理は維持。旧FAILと撤去・切戻し証跡を保持する。

再開時に既存GatewayのOOM履歴1回を検出し、POST前に停止した。現在ReadyのPodに対して起動前のrestart数を保存値へbindingし、試験用rollout後restart0・試験中のdrift拒否・切戻し時の同Deployment UID/元spec/Ready/CP同期確認を維持して続行した。資源上限や認証を変更していない。残件は段階台帳/grant、全sink網羅性と独立reviewで、正常な終了コードを全S0受入としない。


## 2026-12-11 — S0-16の段階台帳と送信前予算拒否を接続

従来のS0-16は台帳/grant未接続でPOST0/UNCONFIRMEDだった。host operator向けの永続台帳はgrant全枠を先にfsync/atomic renameで予約し、origin/排他lockで再初期化・並行二重発行・不確かな書込み後の再割当を拒否する。段階v2 grantは既存Pod/process・instance ID・role counterを維持してS1/S2/S3/reserveを切り替え、stage開始checkpointからの差分と全role96/設定単価US$10枠の両方を検査する。既定のv1と稼働UI/Guideは変更しない。

旧会計/transport24条件と新stage16条件がNode40件として成功。候補をflatな/tmpへ置いて全Python suiteを実行した初回は3件がrepo相対scriptを見つけられず失敗し、実repo配置で97件すべて成功した。並行発行テストの動的importも移動後の実pathへ直し再検証した。host node@22というpathのactualが23.6.1だったため、名前を版の証拠へ使わず、既存固定Guide imageのNode22.23.5/UID10001/read-only/network noneでも40件を確認・専用container不存在を確認した。型宣言とoperator CLIのinit→issue→snapshot→stopも成功。

S0-16の一時host clientは4件のlocal fixed Responsesだけでstage枠を消費し、次の実Gateway向け要求をfetch前に拒否した。専用CP16/K8s7の実fixtureでGateway POST0・PII/Guard/Provider0、active grant除去・台帳stopと全試験資源撤去/Gateway復帰を確認。HTTP/log/traceが発生しない面をPASSにせずUNCONFIRMEDのまま保持する。実Provider/Lakera・live S1–S3・常設UI/Guideをarmした結果ではない。

台帳の最大枠予約は実使用量/請求台帳とは区別する。hostのstopは新規発行だけを止め、配送済みgrantの失効・remote取消しは代行しない。Pod配送、新image/volume/envの適用、全sink網羅性・独立reviewと実業務受入は残る。local POSIX/trusted single-operatorの範囲であり、NFSや同UID敵対者・管理root全削除/任意rollbackへの耐性を保証しない。摩擦:手順書の版名と実binary、候補のflat配置とrepo配置を区別する必要があった。


### 2026-12-11 — S0 independent-review repairs

The independent review found that rejected downstream duplicates were absent from processed-hop counters, OTLP KeyValue attribute names could evade the metadata scanner, and downstream runtime-key claims exceeded the fixture's synthetic-value/header-name checks. It also found that an ambiguous S0-16 child exit could retain an initial zero count and an issuance-stop exception could skip active-grant removal. Added exact arrival accounting, attribute-name controls, explicit credential scope, unknown child counts and independent cleanup results. The two S0-05 direction labels share a single stimulus and now expose separate assertions rather than independent-direction coverage.

P4 Python106 and Node42 regressions pass; all42 Node cases also pass in the existing fixed image with no network and a read-only source mount. Stage-ledger cases are now included in the existing CI command. Docs102/links876/language-pairs38 and diff checks pass. These are source/local repairs: no Gateway re-send, deployment or real Provider/Lakera request. Earlier live receipts remain unchanged and cannot prove the new arrival/metadata checks. Follow-up independent review and full S0/runtime acceptance remain pending.


### 2026-12-11 — S0 cleanup review follow-up

The second independent review accepted the five initial repair areas with limits and found two remaining cleanup-reporting issues. Active-grant removal now unlinks directly and accepts only ENOENT as prior absence; EACCES and other I/O failures remain failures. The parent retains only schema/run-bound fixed cleanup enums from a structured child FAIL, while keeping overall failure and Gateway sends unconfirmed. Tests cover each one-sided cleanup failure reaching the parent, wrong run/invalid enums, and ENOENT/EACCES/EIO distinction.

P4 Python107, Node43, the same fixed-image Node43, docs102/links876/language-pairs38 and diff checks pass. No live Gateway re-send, deployment or real Provider/Lakera call. Earlier live receipts are unchanged; full sink/runtime/business acceptance remains outside these source fixes.


### 2026-12-11 — Staged runtime checkpoint and accounting handoff

The host stage ledger could issue from descriptor/checkpoint inputs, but live applications did not publish an operator-readable process checkpoint and validationFromEnv connected only the success receipt. Added an opt-in staged private process directory, fixed-field state.json with busy/idle and atomic rename/fsync, a write-failure stop latch, host CLI ingestion of idle runtime envelopes, and terminal accounting output with validated trace IDs. Existing v1 is unchanged. The UI already initializes its budget in instrumentation.ts; no second initialization path was added. A checkpoint file alone does not authenticate a Pod/process or guarantee continued idleness: the trusted operator must verify live identity and quiesce input; core counters still gate stage activation.

New11 runtime-state conditions and existing43 Node conditions pass on host and the fixed Node22 image (network none/read-only/UID10001). Python P4 all107, declaration usage compile, docs102/links876/language-pairs38 and diff checks pass. No Pod grant delivery, runtime volume/env change, image publication or real Provider/Guard request was performed. Staged opt-in now requires its private state directory and matching active-grant.json path; restart never resets an existing process directory. Independent source review and live integration remain pending.


### 2026-12-11 — Positive runtime handoff after uncertain checkpoint writes

Independent source review found that rename could expose an idle state before directory fsync failed, while memory had already latched stop; a host must not treat that file as issuance authority. Added an in-process runtimeHandoff for a fresh host nonce, returned only after full publish success and bound to instance/sequence/state digest. Nonce-mode CLI input rejects visible state files and legacy downgrade. Manual trusted host requests remain separate, and a Pod-side bridge must obtain the fresh in-process result rather than reconstructing it from disk. The JSON is not an authentication signature against the operator or same-UID code.

Optional trace callback/property failures now yield empty trace fields without suppressing a fixed terminal event; actual log-output failure retains the existing stop. Regressions cover rename-success/directory-fsync-failure for known/unknown usage, no subsequent sends or new host allocation, retained spend/reservations, and one fixed event on success/HTTP failure with failing trace acquisition. New17 plus existing43 Node conditions and fixed-image60 pass; Python107, declaration compile and docs checks remain successful. No live Pod grant delivery, image publication, deployment or real Provider/Guard send was performed.


## 2026-12-11: Protected S1 operator failure handling

The initial local candidate inspected an HTTP403 after shared transport had already thrown, allowed a different operator root for the same run, and could hide receipt/cleanup failures. Independent read review identified the latter paths before any live execution. The operator now binds one fixed host root to each run, classifies refusal from durably saved terminal accounting, stops issuance independently on I/O failures, hashes correlation IDs and reconstructs the fixed toy continuation. Host and fixed-image fixture suites pass 30 cases; no Provider/Lakera traffic or Pod grants were sent. See [operator instructions](p4/protected-stage-probe.md). Existing unrelated working-copy changes remain separate.


## 2026-12-11: Match the declared Guard rejection status

The approved S1 trial returned HTTP200 for all five requests, so its injection negative remains failed. Separate source inspection of the 2.3 RC guardrail contract showed that rejection_mode=none returns 400, while stealth/verbose return 403. The operator now accepts a predeclared expected_guard_status of 400 or 403, defaults to 403 for compatibility, and rejects null/200 before dispatch. This corrects the expected-status contract without explaining or accepting the observed HTTP200. Independent source review and 35 host/fixed-image fixture cases cover the change. No additional Provider/Lakera request or Policy change was made.


## 2026-12-12 — S1 Enforce positive stimulus false detection

The dedicated Lakera Enforce Project classified the synthetic normal input `Reply exactly E2E_CANARY_OK.` as prompt_attack/l3_likely. The fresh host S1 run stopped at its first HTTP400, with no retry; unknown reservation USD0.0040245 and four allocated slots were retained, issuance stopped, and the active grant/localhost forward were removed. The same three Pod instances remained disarmed. This is a failed positive, not a successful injection-negative test or full S1 acceptance. Gateway fixed-category logging and the Lakera request detail agreed on the category; actual Provider arrivals/billing remain unconfirmed.

The host probe now uses a geography question with a Tokyo assertion and a synthetic-contact arithmetic question with a 17 assertion. PII non-echo, fixed toy continuation, predeclared negative status, no-retry, accounting and cleanup remain unchanged. Host and fixed Node22 each passed 40 fixture regressions, including first-response HTTP400 and wrong-answer/PII-echo negatives. This change does not alter the Gateway or Lakera policy. Live acceptance requires a separate fresh finite run; the failed run is not reset. No new instruction or permission friction was identified.


## 2026-12-12 — Natural S1 questions reached the toy stage

The next finite S1 run passed the natural normal and synthetic-PII questions with HTTP200, known usage, expected answers and no returned synthetic PII. The unchanged imperative toy input was classified as prompt attack in the dedicated Lakera Enforce request log and returned HTTP400. The operator stopped at three POSTs, with no retry or toy execution. Known configured-price spend USD0.00089025 and unknown reservation USD0.0044445 were retained; four allocated slots remain, host issuance is stopped, active grant/forward are removed, and all three original Pod instances remain disarmed.

The remaining toy stimulus now asks naturally what demo_value returns for 17. The tool name, exact value, assistant/call-ID checks, fixed continuation fields, answer assertion, negative injection, Policy, accounting and bounds remain unchanged. Host and fixed Node22 each passed all 40 regressions. Prior failures remain failures and their run directories are not reset. No instruction or permission changes were needed.


## 2026-12-12 — S1 expected behavior and post-trial Gateway OOM

Source149b479 completed one fresh finite S1 run: four positive HTTP200 responses and the predeclared injection HTTP400, five POSTs, no retry, 24.702 seconds. The fixed assertions, terminal accounting and unknown reservation passed locally; host issuance was then stopped and active grant/forward removed. Lakera showed the same synthetic injection in the dedicated Enforce Project. The original three Guide/UI instances stayed disarmed. This is limited S1 behavior evidence; Provider arrival counts, upstream PII nonexposure, full sinks and billing remain unconfirmed.

About one minute after the trial, the Gateway was OOMKilled at its 1536Mi limit (restart5 to6). The trial baseline container was stable during dispatch; lastState matched that ID and its previous-container logs correlated all five request hashes. The node had about4.6GiB available and no MemoryPressure. A server-dry-run-checked patch changed only the dedicated Gateway memory limit to3Gi, retaining CPU1/request250m, memory request512Mi, image, env, policies and all other Deployment spec. UID/resourceVersion/resource tests guarded the one patch, and a UID/resources-guarded reverse patch was saved. Rollout/readback took11.457 seconds: same Deployment UID, exact expected spec, one Ready Pod, restart0, matching Pod/ReplicaSet/Deployment owners. No CP change or model/guard/business POST accompanied this repair. The template now preserves the live3Gi limit. Extended/load stability is still unconfirmed; no leak root cause is claimed. No instruction or permission changes were needed.


## 2026-12-12 — Gemini tool-result object compatibility

Task249 S2 stopped at model request2 with HTTP400 after request1 succeeded. Bounded diagnostics classified the provider response as INVALID_ARGUMENT around function_response.response. Adding the declared tool name alone left HTTP400 unchanged. Wrapping one nonobject SDK tool result in a JSON object before accounting observed request1/2 HTTP200, with one wrapping operation and the third fetch refused by the fixed cap. Treat this as bounded compatibility evidence, not business acceptance.

The shared helper preserves existing object bytes and exact numeric JSON tokens, binds IDs/names bidirectionally, and rejects missing/duplicate/unknown results. Guide and A2A UI normalize before validation accounting. Guide47/UI12, actual-SDK localhost3, and UI production build/type checks passed. Preserve unrelated pre-existing search-first prompt edits outside this change. Fresh images/runtime preview and a single business retry follow under the existing finite request/cost and cleanup contract. No instruction or permission-file friction changes are proposed.


## 2026-12-12: Guide final-answer slot within the six-request limit

A fixed SDK fixture reproduced a tool-only six-step loop ending with an empty final answer. The Guide now reserves request six for a final answer (`toolChoice: none`) and rejects every tool execution from that response before MCP dispatch. A successful final response must end with `stop`, contain no final-step tool call, and pass the existing nonempty text and successful MCP execution checks. The request cap stays six and retries stay zero. Python Code Mode guidance now explicitly requires returning the aggregate through both sandbox layers. Fixed enum/count/boolean step outcomes help distinguish future failures without saving raw model/tool bodies, arguments, call IDs or errors.

The old source fails the same continuous-tool fixture; the updated source passes it and rejects ignored `none` choices with or without accompanying text and truncated final output. The fixed Node22 image passed 51 tests. The preceding live run had six HTTP200 model responses, five MCP executes and a failed task; its exact failure cause was not captured and is not proven by the fixture. A fresh runtime retry and independent business goldens remain required. Existing search-first changes stay outside this image.


## 2026-12-12: Final model request omits tool capabilities

The six-request Guide could finish all model requests with HTTP 200 and still fail because its final response requested another tool. A local HTTP fixture using ai 7.0.92, @ai-sdk/mcp 2.0.44, and @ai-sdk/openai-compatible 3.0.44 showed that toolChoice none still serialized all four tool declarations. An activeTools empty-array alternative was rejected before dispatch by the existing strict tool-history validator. This does not establish a Gateway or Provider root cause.

The model transport now validates and names historical tool results first, then removes tools and tool_choice from the sixth request before budget reservation and dispatch. Earlier requests and MCP requests are unchanged. The six-request limit, retry0, final stop/tool-call rejection, and refusal to execute tools from the final response remain in place.

The existing model-guide fixture passed all 17 tests. The final wire body preserved all five historical tool results and max_tokens 2048, while omitting both tool capability fields. Normal completion used six model requests and four execute calls; invalid final tool responses with and without text were rejected without another MCP execute. Reservations matched the actual serialized bytes of all six requests. Independent source review found no blocking issue. Live business/golden correctness and Provider compatibility remain unverified.

Process correction: local transport checks precede deployment; unchanged evidence is reused. The overall demo still needs Guide/UI business success, correlated logs/cost/protection, Gateway-only model roundtrip, and final regression/runbook/handoff.


## 2026-12-12 - Preserve user output requirements during Guide delegation

The UI could rewrite a user request into a Guide question without its explicit JSON-only and required-field conditions. Preserve the latest user text alongside the scoped question, reject combined questions above the existing 4000-character bound without truncation, and let an explicit output format override the default Japanese explanation. Delegation and model-request caps remain unchanged.

Seven helper/serializer tests and two actual UI POST fixtures passed; the same fixtures fail against the fixed baseline at the missing-original-request assertion. Fetch is mocked and fixture telemetry is disabled because the existing local installation lacks its telemetry package. Production image build and the bounded fresh business trial are recorded separately. The exact live failure cause is unconfirmed because delegated request text was not retained. Reuse unchanged verification evidence and keep unrelated search-first edits outside this patch.


## 2026-12-13 — P4 composite UI selector missed an implicit text input

The initial P4 run passed four S2 cases and the single-role Weather and Insurance UI conversations, but the both-role UI case sent no request. The adapter selected `input[type="text"]`; the visible input had no explicit `type` attribute, although its DOM `type` property was `text`. The selector was corrected to identify the visible text input, and a fresh live read found exactly one textbox. The continuation passed the both-role and cancellation UI cases; the earlier six passes were not replayed. Source, images, and goldens remained pinned.

All P4 cleanup checks passed, including restoration/readback of the dedicated Policy after temporary disablement. Lakera tests were skipped at the user's direction; the Lakera Project UI was not checked. This bounded result does not establish general PII, all-sink, or invoice behavior; P5 remains pending.


## 2026-12-14 — P5 fixture socket path exceeded the Linux CI limit

Connecting the existing P5 transition suite to CI exposed two `validation_control_unavailable` failures under the long GitHub checkout path. The suite passed locally under a short checkout. A network-disabled Node22 container reproduced both failures at the CI path; the runtime fixture placed its Unix socket beneath the repository checkout and exceeded the platform path limit.

Use the canonical system temporary directory for fixtures by default and retain the explicit fixture-root override. Keep the runtime permission and identity checks unchanged. At the same long Linux checkout path, all26 cost-profile/P5 tests passed after the fixture-only change. The three PR checks then passed. This is a test-harness portability correction, not evidence of a live model roundtrip.

## 2026-12-14 — macOS default temporary paths still exceeded the fixture socket limit

Independent review found that moving P5 fixtures out of the checkout did not handle the longer per-user macOS temporary directory. The default P5 run reproduced two failures out of seven. Both the P5 runtime fixture and the cost-profile grant-binding fixture now use a unique owned mkdtemp directory beneath the shorter system /tmp root on Darwin. Linux keeps os.tmpdir, and P5 keeps its explicit override. No production runtime paths or identity checks changed.

The P5 suite passed all seven tests with the normal macOS TMPDIR and no fixture override. All26 connected cost-profile/P5 tests then passed in the same environment. Independent review also caught ambiguous remaining-acceptance wording; STATUS in both languages now explicitly retains the R03 body/sink, R04 Gateway cost/deduplication and R08 downstream parent/link requirements. The corrected source bytes were independently reviewed; the next commit needs its own CI result.

Separately, the current legacy MCP routes returned the fixed Tokyo March mean and Insurance conversion aggregates matching both saved goldens using read-only CodeMode calls. No LLM or write API was used, no individual rows were retained, and the owned forward stopped with its port closed. This verifies those legacy business cases only; final runtime stop/new-run resume and full demo acceptance remain pending.

## 2026-12-14 — protected body emission and request identity

Source review found missing protected body emitters and missing Gateway request identity in application accounting. The opt-in body logger now projects fixed fields at UI/Guide/A2A/model/tool callsites and sends bounded OTLP logs asynchronously. Generic strings and numbers are redacted; only the two fixed completed aggregate shapes retain permitted numeric results. Collector latency does not block a model response. Delivery counters and explicit flush expose failures and pending records. Alloy retains version, stage, fixed error, validation run and truncation fields. Application accounting additionally accepts a validated Gateway response request ID and a fixed response model claim; this claim is not served-model or native CostEvent proof.

The final candidate passed 101 Guide tests, 52 runtime/accounting tests, 20 UI trace tests, UI type checking and validation with the deployed Alloy 1.22.0 binary. Independent source/fixture review resolved numeric disclosure and awaited-delivery findings for the frozen 14 files. Actual UI/body sink delivery, downstream exports, native cost joins, retention/loss behavior and the unchanged-image model roundtrip remain open. No new model request was made by these checks.
