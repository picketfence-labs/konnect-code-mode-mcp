# Dev Design Brief: konnect-code-mode-mcp

> English: [design-brief.en.md](design-brief.en.md)

> デモ利用者は[構成](../ARCHITECTURE.md)・[STATUS](../testing/STATUS.md)・[台本](../DEMO.md)から参照してください。本書は開発判断と時点付き要件の記録です。以下の9月のGA予定・版は履歴として扱います。

構成説明は[承認済み2DPアーキテクチャ](../ARCHITECTURE.md)を参照。全体をつかむ俯瞰図から詳細3図へ進み、採用設計と稼働/限定実証/予定を区別します。

2026-12-03対応関係の修正: Chat UIの対話・委譲処理と、A2A委譲先Insurance Guide／Weather Guideを区別する。旧A/B表記は実名と役割表へ置換。本人の訂正は『想定内』であり、必要なUI改変・Agent追加は許容する。全体構成、滑らかなUX、経路に合う通信方式、観測可能性、実演の成立を受入基準とする。今回の作業は文書/図の修正。

2026-12-03に2DP構成を本人が承認。DP1=標準Gateway3.15、DP2=専用AI Gateway2.3.3。Insurance/Weather Guideも同一Minikubeの別Deployment/Serviceへ置き、自作imageはghcr digest固定。[ADR0010](decisions/0010-two-dataplanes-kubernetes.md)に変更影響と段階を記録した。[Kubernetes配備契約](kubernetes-target.md)にwriter/image/段階/未配備を定義。

## 2026-12-14: 固定会話と残る受入

**P5更新（2026-12-14）:** OpusとGeminiでWeather／Insuranceの固定会話がそれぞれ成功しました。Gemini Insuranceの最終検証は公開済みGuide source `1a1e5c0`で実施し、終了時の停止・3runtimeのgrant撤去・Gemini targetsと専用Policyの復元を別担当が確認しました。失敗分を含む累計は294要求、設定単価換算の既知費用＋未知予約はUSD 2.03164425です。Opus成功時と最終Gemini成功時のGuide imageは異なるため、同一コード・env・imageを保つモデル往復は未完了です。

## 2026-12-04: 専用runtimeと観測基盤

Operator2.4.0/chart1.5.0と専用AI Gateway2.3.3を配備済み。P3のAlloy1.22.0/Tempo3.1.1は既存Lokiへの保護ログ保存とGrafanaの相互参照を実証し、隔離生成MCP/APIではSDKの実親子を2回確認した。試験資源は撤去済み。常設Gateway/UI/Guide exporterと実KongAI/Lakera結合は未完了。[P3手順](../testing/p3/README.md)を参照。

標準`demo-repo/v0.1`を適用し、既存Operator/Kubernetes recipeを維持する。labkitや二重Helm writerは追加しない。人が編集する正本は`config/observability/`、`scripts/e2e_p3_observability.py`が専用Kubernetes6資源をrenderし、`e2e_p3_grafana.py`が専用UID2件だけを管理する。生成manifest/実環境receiptはGit外、再利用可能な合成結果は`docs/testing/evidence/`。既存UI/API pathは再実装を避ける理由付き例外として維持する。

P4は`services/guide-agent/`のSDK1.3.0/Express5.3.0/Node22.23.5 protocol hostを2役の独立Deployment/Serviceへ置く。限定fixtureのためMinikube cacheと実content ID/Never pullを使う例外を採用し、正式Guideのghcr digest配布は維持・未完了とする。9契約、7境界test、実Podの通常/逐次stream/取消し10件が成功。専用Konnect Agent2件は`config/konnect/e2e-guide-agents.yaml`のsaved planを本人承認後12/5に適用し、readback・再plan変更0とGateway越し10件を確認。Guide source0.2.0には明示モデル/MCP runtimeを追加し、固定fixtureの20契約とNode22 imageで確認済み。UI sourceもA2A限定結合済みだが、実Provider/業務API、稼働UI/Guide切替、全hopは未受入。[runtime契約](../testing/p4/model-runtime.md)を参照。[P4手順](../testing/p4/README.md)を参照。

## 2026-12-01: Agent MCP End-to-Endの着手

Project計画v1.0を本人が合意し、`feat/agent-mcp-e2e-demo`でP0/P1に着手した。
現在の変更・影響・有限実証・文書整理mapは[作業入口](../testing/p1/README.md)を正本とする。
AI Gatewayは2.3.3、Operatorは2.4.0を対象にする。新構成の実証と共有資源の更新は未完了。
以下の2026-09の要件・版・完了記録は既存デモの背景であり、新構成の受入証拠には転用しない。

Kong Konnect Context Mesh（Code Mode MCP相当機能）のデモ・技術検証リポジトリの基本設計。
[Dev Repo Bootstrap Checklist](https://github.com/picketfence-labs/obsidian-vault/blob/main/06-Templates/Dev%20Repo%20Bootstrap%20Checklist.md)
Step 0.5に基づき作成（Obsidian Vault側 `01-Projects/2026-09_konnect-code-mode-mcp` Projectでの
ヒアリング結果、2026-09-04時点）。

## 1. Projectゴール
Kong Konnect Context Mesh を使い、AIエージェントのLLMトークン量削減を実証する、**社内向けの継続的な
リファレンスデモ**を本リポジトリに一本化して整備する。Context Meshはまだ GA 前（2026年9〜10月予定）
のため、kongctl/Terraform では完結できず Konnect UI 上の手動操作を含む運用体系を前提にする。

## 2. 要件

### 現在（今回のスコープで確実に必要なもの。優先順）

1. ~~**Kong Operator の image tag アップグレード検証（最優先）**~~ → **完了（2026-09-04）**:
   社内SE手順書（`kong-operator`チャートを`docker.io/kong/nightly-kong-operator:20260623`に
   固定する内容。Vault側
   `01-Projects/2026-09_konnect-code-mode-mcp/notes/Kong Operator Context Mesh - SE's.md`参照）
   では、当時「デプロイしても Konnect 側で MCP Server の状態確認が取れない」という
   Kong Operator 側のバグの回避策としてこのタグに固定していた。`docker.io/kong/nightly-kong-operator:20260904`
   （Helm chart `kong-operator` `1.3.0`→`1.4.0`）へアップグレードし、Konnect UI 上で
   MCP Server のステータスが `healthy` のまま回帰無く動作することを検証済み。詳細:
   [ADR-0005](decisions/0005-kong-operator-image-tag-upgrade.md)、
   [troubleshooting-log.md](../testing/troubleshooting-log.md)。
2. ~~**リポジトリの一本化**~~ → **完了（2026-09-04）**: これまで `~/LOCAL_REPO/context-mesh`
   （upstream `kong-gateway/context-mesh` の reference clone。Obsidian Vault
   `07-Sources/repos/kong-gateway-context-mesh` に登録済み・**変更禁止の参照専用**）を実運用の
   起点にして Kong Operator インストール・Konnect UI 操作を行っていたが、社内SE手順書の
   Kong Operator インストール手順（Helm/CRD 定義）を [deploy/kong-operator/](../testing/setup/kong-operator/README.md)
   に取り込み、本リポジトリ（`konnect-code-mode-mcp`）だけで再現できるようにした。詳細:
   [ADR-0003](decisions/0003-repo-consolidation.md)。
3. ~~**mock-api の Kong DP 経由到達検証**~~ → **完了（2026-09-04）**: `deploy/kong/mock-api-kong.yaml`
   の KongService/KongRoute は既に `PROGRAMMED: True` だったため、利用者に `minikube tunnel`
   を手動起動してもらい（対話的な `sudo` 入力が必要なためエージェント単独では起動不可）、
   `curl http://localhost/mock-api/health`・`/cities`・`/temperatures` がいずれも Kong 経由
   （`X-Kong-Upstream-Latency` ヘッダーで確認）で到達可能であることを確認した。詳細:
   [ADR-0001](decisions/0001-mock-api-service-exposure.md)。
4. **CLAUDE.md の「未確定事項（要確認）」を最新化する**（2026-09-04レビューで判明: 3件のうち
   2件は Obsidian Vault 側の既存知見で、1件は今回発見した社内SE手順書で、いずれも**既に
   解決済み**。新規調査は不要で、CLAUDE.md へ解決内容を書き戻すだけで完了する。実施済み
   → CLAUDE.md「未確定事項」参照）。

### 将来（今回はやらないが、優先順位2番目以降として控える）

5. ~~**Chat UI 構築**~~ → **完了（2026-09-04）**: 現状は Claude Code CLI の `claude mcp add`
   経由でエージェントを接続しCLI上でプロンプトを打っているだけで一般向けに見せられる
   Chat UI が無かった問題を解消。技術スタックは[ADR-0004](decisions/0004-chat-ui-tech-stack.md)
   で決定済み（Next.js + Vercel AI SDK + `@ai-sdk/mcp`）だったが、実装時に利用者の指示で
   LLMプロバイダをGemini（`@ai-sdk/google`）に、デプロイ形態をMinikube上のコンテナ化に決定
   （ADR-0004更新済み）。`chat-ui/`（Next.js App）と`deploy/chat-ui/chat-ui.yaml`を追加し、
   実際にPodとしてデプロイした状態で「過去10年の3月の平均気温Top5」等のクエリを送信、
   Code Mode経由（`search`→`get_schema`→`execute`）で正しい集計結果が返ることをブラウザ
   （Playwright）で確認した。
   **Chat UI構築とは別に、利用者個人のClaude Code（CLI）からの継続的な接続は
   Obsidian Vaultセッション側が`--scope user`で設定する**（本リポジトリの開発セッションの
   スコープ外。2026-09-04、利用者の判断）。
6. ~~**ログ基盤整備**~~ → **完了（2026-09-05）**: mock-api・MCP Server のログを、それまでは
   コンテナログを直接見て確認していた問題を解消。`grafana/loki-stack` Helm chart（Grafana Loki
   + Promtail）を`observability` namespaceにデプロイし、Kong DP経由（`/grafana`）で公開。
   実際にchat-ui経由でクエリを送信し、mock-api・MCP Server双方のログがLoki APIで収集・検索
   できることを確認した。詳細: [ADR-0006](decisions/0006-log-observability-stack.md)、
   [deploy/observability/README.md](../testing/setup/observability/README.md)。
7. Context Mesh の GA（2026年9〜10月予定）に伴う仕様変更への追随（継続的なメンテナンス）。
8. 社内リファレンスとしての継続運用・Obsidian Vault（`02-Areas`/`07-Sources`）への知見フィード
   バック窓口としての役割を保つ。

## 3. アーキテクチャ

[![設計ブリーフ: Context Mesh デモ アーキテクチャ](../assets/diagrams/design-brief-architecture.png)](https://picketfence-labs.github.io/diagrams/7b178ebe12a3/)

*（画像クリックでインタラクティブ版を開く）*

- Konnect Control Plane（`context-mesh-demo`）⇄ Kong Operator（`mcp-server` feature-gate）⇄
  K8s DataPlane（`kong/kong-gateway:3.14`、replicas 3）
- mock-api（気温データ、FastAPI、ClusterIP）は、(a) クラスタ内から Service DNS で直接到達可能
  （MCP Server Pod が使う経路）、(b) `KongService`/`KongRoute`（`/mock-api`、strip_path）で
  Kong DP 経由でも公開している（Mac からの直接到達性確認用、`minikube tunnel`必要・
  **検証済み、2026-09-04**）。
  **注意（2026-09-04レビューで訂正）**: (b)の`/mock-api`ルートは mock-api への直接アクセス用の
  デバッグ経路であり、**AIエージェントが実際に接続するデモ本体のMCPエンドポイントとは別物**。
  **確定済み（2026-09-04、Chat UI着手前の実機確認）**: 実際の接続URLは
  `http://localhost/mcp/world-monthly-temperature`（Kong DP + `minikube tunnel`経由、
  既存の`KongRoute mcpserver-test-30f18e2a`）。JSON-RPC `initialize`→`tools/list`で
  `list_tools`/`search`/`get_schema`/`execute`の4ツールを確認し、`serverInfo.version`は
  `3.3.1`（FastMCP）だった。追加のUpstream認証ヘッダーはMCPハンドシェイク自体には不要
  （upstream APIキーはサンドボックス内コードが使う設定で別レイヤー）。
- Konnect UI 上で mock-api の OpenAPI spec を「Source」として登録 → MCP Server
  （`search`/`get-schema`/`execute` の3ツール）が自動生成 → Code Mode（FastMCP `CodeMode`
  transform）でクエリごとに動的コード生成・サンドボックス実行

**既存の判断ポイント（ADR化済み、`docs/development/decisions/`参照。ここでは概要のみ）**:
- [0001](decisions/0001-mock-api-service-exposure.md): mock-apiの公開方式
  （LoadBalancer/MetalLB → ClusterIP + `minikube tunnel`/`kubectl port-forward`併用）
- [0002](decisions/0002-demo-api-choice.md): デモAPIの選択（SE手順書のFlights/OpenWeather
  サンプルではなく独自のmock-apiを採用）
- [0003](decisions/0003-repo-consolidation.md): 実運用手順の一本化先
  （`~/LOCAL_REPO/context-mesh`から本リポジトリへ）
- [0004](decisions/0004-chat-ui-tech-stack.md): Chat UIの技術スタック
  （Next.js + Vercel AI SDK + `@ai-sdk/mcp`）
- [0005](decisions/0005-kong-operator-image-tag-upgrade.md): Kong Operatorのimage tag
  アップグレード（`20260623`→`20260904`、バグ回避策の解消）

## 4. 技術スタック

- Kubernetes（minikube, driver=docker, macOS）
- Kong Operator（Helm chart `kong/kong-operator`）/ Kong Gateway 3.14（hybrid, `DataPlane` CRD）
- FastMCP（Python, `CodeMode` transform）/ oas-to-python（Go, OpenAPI→FastMCPサーバー生成）
- Konnect UI（MCP Server / Source登録、手動操作）
- **Chat UI（完了、2026-09-04）**: Next.js 16 (App Router) + React 19 + Vercel AI SDK
  （`ai@7.0.92`/`@ai-sdk/google@4.0.63`/`@ai-sdk/react@4.0.95`/`@ai-sdk/mcp@2.0.44`）。
  `@ai-sdk/mcp`の`createMCPClient`でMCPサーバー（Kong DP内部Service DNS経由）にStreamable
  HTTP接続。LLMプロバイダはGemini（`@ai-sdk/google`、利用者判断でOpenAIから変更）。
  `chat-ui/`（アプリ本体）・`deploy/chat-ui/chat-ui.yaml`（K8sマニフェスト）。
  詳細・判断根拠は[ADR-0004](decisions/0004-chat-ui-tech-stack.md)
- **ログ基盤（完了、2026-09-04）**: Grafana Loki + Promtail（`grafana/loki-stack` Helm chart）
  を`observability` namespaceにデプロイ。chat-uiは`onEnd`でtoken使用量・tool呼び出し回数を
  構造化JSONログとしてstdout出力し、MCP Server（`app.py`はControl Plane生成のためこの
  リポジトリから変更不可）は既存の非構造化ログをそのまま収集する。詳細・技術選定の理由は
  [ADR-0006](decisions/0006-log-observability-stack.md)、デプロイ手順は
  [deploy/observability/README.md](../testing/setup/observability/README.md)

### OpenAI 互換の LLM 接続（0.4.0）

`poc-env` の既存プロファイル（main `c7f4ec6`）に合わせ、Kubernetes、Kong Operator、既存の Weather・Insurance MCP を使う。UI と BFF は `chat-ui/`、Kubernetes の設定は `deploy/chat-ui/chat-ui.yaml`。既存の配置を採用し、新規の生成基盤を追加する必要はない。

Chat UI は `@ai-sdk/openai-compatible` で Chat Completions に接続できる。サーバーの環境変数で接続先とモデルを選び、Secret が認証情報を供給する。互換 API が使用量だけを含む SSE イベントを送った場合は、SDK が取り込める形へ補う。Mac 用の `chat-ui/.env.example` は Claude Opus 4.6 と Weather・Insurance の両ルートを選択する。プロバイダーを省略した既存の環境では Google Gemini を使う。

利用手順は [deploy/README.md](../testing/setup/local-runtime/README.md) を参照。切り替え前に [World Weather](../testing/scenarios/TEST_WORLD_WEATHER.md) と [Insurance](../testing/scenarios/TEST_INSURANCE.md) の集計値を確認する。管理者は `kubectl` で Chat UI の Deployment と専用 Secret を管理し、必要に応じて直前のリビジョンへ戻す。Gateway と MCP の既存設定は各資源の管理者が扱う。

## 5. 検証方法（テストケース）

- **image tag アップグレード**: 新タグで Kong Operator を再インストール →
  `KonnectGatewayControlPlane`/`DataPlane` の Ready 確認 → Konnect UI 上で MCP Server の
  status が `healthy` になることを確認（旧タグでは確認できなかった問題が解消されているか）
- **mock-api の Kong DP 到達**: `minikube tunnel` 起動 → `curl http://localhost/mock-api/health`
  が 200 を返すことを確認。**実施済み（2026-09-04）**: 利用者が `minikube tunnel` を手動起動
  （対話的sudo入力が必要なためエージェント単独では起動不可）、`health`/`cities`/`temperatures`
  いずれもKong経由で到達可能と確認。詳細: [ADR-0001](decisions/0001-mock-api-service-exposure.md)
- **デモ本体**: Konnect UI 経由で MCP Server 定義 → AIエージェントから
  「過去10年の3月の平均気温Top5」等のクエリを実行 → レスポンスが集計後の少数件のみであること
  （生の12,000件がLLMコンテキストに流れないこと）を確認
- **外部依存の前提条件確認**: 現テナントで MCP Composer/Context Mesh が利用可能であることは
  既に確認済み（Obsidian Vault `07-Sources/repos/konnect-code-mode-mcp` 参照）。
  Kong Operator の nightly tag は `docker.io/kong/nightly-kong-operator` のタグ一覧から、
  後方互換性を確認しつつ最新に近いものを選定する
- **リポジトリの一本化（要件2）**: 本リポジトリのみを新規に clone した状態から、Kong Operator
  インストール〜Konnect UI操作〜デモクエリ実行までの一連の手順が、`~/LOCAL_REPO/context-mesh`
  への依存やそちらの手順書を別途参照する必要なしに完了できることを確認する
  （2026-09-04レビューで追加。従来この項目には検証基準が無かった）。**実施状況（2026-09-04）**:
  [deploy/kong-operator/README.md](../testing/setup/kong-operator/README.md)に手順・マニフェストを
  取り込み、既存の稼働中リソース（Helm release / Konnect CRD群）の実際の設定値と一致させて記述した。
  ただし「新規cloneからのゼロ構築」の実機再現は**未実施**（既存のKonnect Control
  Plane/DataPlaneを壊して作り直すコストが高いため見送り。次にクラスタを作り直す機会に検証する）
- **CLAUDE.mdの未確定事項解消（要件4）**: 本ファイル・CLAUDE.mdへの反映内容
  （Code Mode常時有効・現テナントでのMCP Composer稼働状況・feature gate投入コマンド）が、
  実際にKong Operatorをインストールした際の実機の挙動と一致することを確認する
  （2026-09-04レビューで追加。ドキュメント反映のみで済ませず、実機で裏取りする）

## 6. 成果物

- 本リポジトリに一本化された、再現可能なセットアップ手順（Kong Operatorインストール〜
  Konnect UI操作〜デモクエリ実行）
- 本Design Brief（`docs/development/design-brief.md`）・ADR（`docs/development/decisions/`）・troubleshooting-log
  （`docs/testing/troubleshooting-log.md`。いずれも2026-09-04整備済み）
- Chat UI（Next.js + Vercel AI SDK、[ADR-0004](decisions/0004-chat-ui-tech-stack.md)）
- ログ基盤（Grafana Loki + Promtail、[ADR-0006](decisions/0006-log-observability-stack.md)）

## 7. 関連する既存知見・参照先の棚卸し

### (a) Obsidian Vault Area「Konnect - Context Mesh」の現在地（2026-09-04時点の理解、転記）

- Context Mesh（Code Mode MCP相当機能）の **GA予定: 2026年9〜10月**。Konnect UI上の名称は
  「Context Mesh」（配下に「MCP Servers」「Sources」の2サブメニュー）
- 概要: OpenAPI specを「Source」として複数登録 → `search`/`get-schema`/`execute`の3ツールのみを
  MCPサーバーとして公開（CloudflareのCode Mode MCPと同一コンセプト）。実装基盤はOSSの
  **FastMCP**ライブラリの`CodeMode` transform。Kong独自の付加価値は「OpenAPI spec →
  実行可能なFastMCPサーバーコードを自動生成し、Kubernetes上にライフサイクル管理込みで
  デプロイする」レイヤー（`oas-to-python`生成器 + Kong Operator）。Kong Data PlaneはKubernetes
  のPodとして稼働しKong Operatorで管理。コード生成・実行のサンドボックスはData Planeと
  同じクラスタ内で稼働
- 前提プラットフォーム: Kong Konnect（Kong Gatewayのクラウド管理プレーン）
- 関連するが別物: 「AI Gateway」（`AIGatewayMCPServer`）は独立した別製品ライン。Context Mesh
  チームは一時、MCPサーバーPodをこれでACL制御付きにラップする構成を検討したが、
  「MCPプロトコルでMCPサーバーと会話できない」ことを理由に不採用（Ingress Gateway構成を維持）
- 継続観測ポイント: Kong Operator側のバグ（本Design Brief2章で扱っているimage tag固定の件、
  2026-09-04時点でVault側にも記録済み）、`oas-to-python`（Go）と`mcp-server-code-gen`
  （TypeScript/Nunjucks）でコード生成ロジックが二重実装になっている経緯・統合予定は未確認、
  Visual Workflow Editor（`mcp-translator`）はOn Hold（本デモでは不使用）
- （公開情報にはこの機能の十分な技術詳細が無いことを2026-08時点で確認済み。上記はインサイダー
  情報＋一次リポジトリ調査に基づく）

### (b) ローカル参照ホワイトリスト候補（Obsidian Vault `07-Sources`、変更禁止・参照専用）

- `kong-gateway-context-mesh`（`~/LOCAL_REPO/context-mesh`）: コード生成器・ランタイム
  （`oas-to-python`/Go、`init-container`/`mcp-server-runner`）。**本リポジトリの`.claude/settings.json`
  の`additionalDirectories`で読み取りアクセス許可済み**
- `kong-operator`（`~/LOCAL_REPO/kong-operator`）: Kubernetesオペレーター本体。`MCPServer`
  （Konnectミラー）/`MCPServerDataPlane`（実体管理）の2 CRDに分離した実装。**同様に読み取り
  アクセス許可済み**
- `kong-konnect-context-mesh`: Control Plane実装（Node.js/TypeScript+PostgreSQL、NestJS）。
  ローカルclone無し、必要時はGitHubへ直接アクセスして確認する

## 検証ログ
- 2026-09-04: 初版作成。Obsidian Vault Projectでのヒアリングにより、社内SE手順書
  （`~/LOCAL_REPO/context-mesh`を起点としたKong Operatorインストール・Konnect UI操作）の
  存在と、image tag固定がバグ回避策だったこと、Chat UI・ログ基盤が未整備であることが判明し、
  それを反映して作成。
- 2026-09-04（続き）: Chat UIの技術スタックを、利用者の指示（`kong-secure-rag`・
  `kong-azure-obo-demo`を参考にする、特に好みは無い）に基づき決定
  （[ADR-0004](decisions/0004-chat-ui-tech-stack.md)）。合わせて、利用者個人のClaude Codeから
  デモへ継続的に接続する設定（`--scope user`）はObsidian Vaultセッション側の責務と明確化した
  （本リポジトリの開発セッションのスコープ外）。
- 2026-09-04（レビュー）: 利用者からの依頼でObsidian Vaultセッションが本ファイルをレビューし、
  4件の指摘を反映。(1) CLAUDE.mdの「未確定事項」3件はいずれも既に解決済みだったが未反映
  だったため書き戻した（項目4を「新規調査不要、反映のみ」に修正）。(2) `KongRoute /mock-api`が
  デモ本体のMCPエンドポイントと誤解されかねない記述をADR-0001・本ファイル3章で訂正し、
  実際の接続URLは未確定である旨を明記。(3) 要件2（リポジトリ一本化）・要件4（未確定事項解消）に
  検証基準が無かったため5章に追加。(4) 3章「既存の判断ポイント」の記述が
  「ADR未整備・追加予定」のまま古くなっていたため、実際のADR 0001〜0004へのリンクに置き換え。
- 2026-09-04（開発セッション、要件1実施）: Kong Operatorのimage tagアップグレード検証を実施。
  `~/LOCAL_REPO/kong-operator`のCHANGELOG/git history調査により、固定タグ`20260623`が
  Konnect側ステータス確認不可バグの修正コミット（PR #4795、2026-07-07マージ）より前だったことを
  特定。利用者の判断で最新nightly`20260904`（Helm chart`1.3.0`→`1.4.0`）へアップグレードし、
  アップグレード前後ともKonnect UI上で"Healthy"表示・回帰無しを確認（利用者が実機確認）。
  詳細: [ADR-0005](decisions/0005-kong-operator-image-tag-upgrade.md)、
  [troubleshooting-log.md](../testing/troubleshooting-log.md)。
- 2026-09-04（開発セッション、要件3実施）: mock-apiのKong DP経由到達を実機検証。
  `minikube tunnel`は対話的な`sudo`パスワード入力を要求するためエージェント単独では
  起動できず、利用者に手動起動を依頼。起動後`curl`で`health`/`cities`/`temperatures`いずれも
  Kong経由（`X-Kong-Upstream-Latency`ヘッダー確認）で到達可能と確認。MetalLBと異なり
  docker driver環境の制約を受けないことも判明。詳細:
  [ADR-0001](decisions/0001-mock-api-service-exposure.md)。
- 2026-09-04（開発セッション、Chat UI着手前の確認）: `minikube tunnel`常駐中に既存の
  MCP Server（`mcpserver-test-30f18e2a`、Konnect名`world-monthly-temperature`）へJSON-RPCで
  直接ハンドシェイクし、3章の未確定事項2点を解消。(1) 実際の接続URLは
  `http://localhost/mcp/world-monthly-temperature`（`/mcp/<server名>`形式、想定通り）。
  (2) `serverInfo.version`が`3.3.1`だったため、CLAUDE.md「残る未解決事項」（本番FastMCP
  バージョン3.3.1/3.4.x未確認）も解消（`oas-to-python`の`runtime-requirements.txt`ピン留めと
  一致）。`tools/list`で`list_tools`/`search`/`get_schema`/`execute`の4ツールを確認。
- 2026-09-04（開発セッション、要件5実施）: Chat UI（`chat-ui/`）を実装し、Minikube上に
  コンテナ化してデプロイした。LLMプロバイダはADR-0004時点の想定（OpenAI）から利用者の
  指示でGemini（`@ai-sdk/google`）に変更、APIキーはK8s Secret経由で注入。MCPサーバーへは
  Kong DPの内部Service DNSで直接到達（`minikube tunnel`不要）。ローカル`next dev`と
  Minikube上の実Pod両方で、実際に「過去10年の3月/8月の平均気温Top5」等のクエリを送信し、
  Code Mode経由（`search`→`get_schema`→`execute`）で正しい集計結果（都市名・気温）が
  返り、ツール呼び出しと応答サイズがUI上で可視化されることをPlaywrightで確認した。
  実装中の発見: `@ai-sdk/mcp`のツールは`type: 'dynamic-tool'`として届くため通常の
  `'tool-<name>'`と別処理が必要、`streamText`は`stopWhen: stepCountIs(N)`無しだと
  最初のツール呼び出し1回で止まる、`docs/testing/setup/local-runtime/README.md`のKong DP Service検索コマンドの
  ラベルセレクタが実在しないものだった（修正済み）。詳細:
  [ADR-0004](decisions/0004-chat-ui-tech-stack.md)、[troubleshooting-log.md](../testing/troubleshooting-log.md)。
- 2026-09-04（開発セッション、要件6実施）: ログ基盤を整備。利用者との相談の結果、
  「AI/MCP評価特化型」の方向性のうち、自己ホストコストの重いLangfuseや連携実績の薄い
  Arize Phoenixではなく、「構造化ログ + Grafana Loki + Promtail」を採用（詳細・比較は
  [ADR-0006](decisions/0006-log-observability-stack.md)）。調査の過程で、MCP Server実体
  （`app.py`）はKonnect Control Planeが生成しPod起動時に取得するため**このリポジトリから
  変更できない**という制約が判明し、計装は自分たちで書いているchat-ui側（`onEnd`での
  token使用量・tool呼び出し回数の構造化JSONログ）に限定し、MCP Server側は既存の
  非構造化ログ（Code Mode生成コード・`call_tool`結果）をそのまま収集する方針に転換した。
  `grafana/loki-stack` Helm chartを`observability` namespaceにデプロイし、実際にchat-ui
  経由でクエリを送信、Loki APIで構造化ログ・MCP Serverログ双方が収集されていることを確認
  済み。デプロイ手順: [deploy/observability/README.md](../testing/setup/observability/README.md)。
- 2026-09-05（開発セッション、利用者からの指摘への対応）: chat-uiがmock-api・MCP Serverと
  異なりport-forward頼みだった非対称を解消するため、Kong DP経由（`http://localhost/chat-ui`）
  での公開に変更。ホストベース（`nip.io`等）とパスベース（`/chat-ui` + Next.js
  `basePath`）を比較し、mock-api等と統一感のあるURL構造になるパスベースを利用者の指示で採用
  （詳細: [ADR-0007](decisions/0007-chat-ui-kong-route-exposure.md)）。実装中、`basePath`
  設定だけでは`useChat()`のAPI呼び出し先（`/api/chat`）とreadinessProbe/livenessProbe
  （`/`）の2箇所が自動的にプレフィックスされないという想定外の挙動が判明し、両方を手動で
  `/chat-ui`込みに修正（詳細: [troubleshooting-log.md](../testing/troubleshooting-log.md)）。
  `http://localhost/chat-ui`へ実際にデモクエリを送信し、期待通りのTop5が返ることを確認済み。
