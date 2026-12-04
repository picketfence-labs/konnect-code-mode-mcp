# CLAUDE.md

このリポジトリで作業する Claude / コーディングエージェント向けのプロジェクト指針。

**基本設計（現在＋将来の要件・アーキテクチャ・優先順位）は [docs/design-brief.md](design-brief.md) を参照。
本ファイルより詳細な背景・判断根拠はそちらが上位情報源。**

## プロジェクト概要

Kong Konnect の **Context Mesh**（<https://github.com/kong-gateway/context-mesh>）を使い、
**AI エージェントの LLM トークン量削減**を実証するサンプル/デモを構築する。

- 核心機能: **Code Mode**（FastMCP の `CodeMode` transform）。API から取得した大量データを
  サンドボックス内 Python で加工し、**加工後の小さな結果だけ**を AI エージェントに返す。
- 詳細な調査結果・実装方針は [CODE_MODE.md](history/CODE_MODE.md) を参照（本ファイルの上位情報源）。

## デモの目的（受け入れ条件）

API が約 1 万件のレコードを返す状況で、AI エージェントからのリクエストに応じて以下を実行し、
**結果のみ**を返せることを示す:

1. レコードのグループ化
2. グループごとの特定フィールド値の集計（Sum / 平均）
3. 算出値の Top5 のみを AI エージェントに返す

さらに、MCP エンドポイントが tool リクエストとしてデータ加工要件も受け付け、Code Mode で
データ処理を含む MCP サーバーを生成する、という一連の流れを見せる。

### 具体的なテストケース / データ

- テストデータ: **世界主要 100 都市 × 12 か月 × 10 年 (2016–2025) = 12,000 レコード**
  （[mock-api/](../../mock-api/)、実データが無いため決定論的に生成した近似値、`temp` は摂氏 °C）。
- **正規化**された 2 エンティティ:
  - `cities`: `id, city, country, latitude, longitude`（100 件）
  - `temperatures`: `id, city_id (FK→cities.id), year, month, temp`（12,000 件）
- API エンドポイント:
  - `GET /cities`（listCities）: 全都市の **id と都市名のみ**
  - `GET /cities/{city_id}`（getCity）: 1 都市の詳細
  - `GET /temperatures?city_id=`（getTemperatures）: 指定都市の気温（**city_id 必須**）
- 想定クエリ: **「過去 10 年の 3 月の平均気温 Top5 を取得」**。正規化のため、サンドボックス内で
  `listCities` → 各 `getTemperatures(city_id)` をループ集計する（**約 100 回のツール呼び出し**）。
- このデータ/モック API は**ローカル単体検証と Konnect 実証テストの両方で上流 API として再利用**する。
- 検証手順: [CODE_MODE_LOCAL_TEST.md](../testing/code-mode/CODE_MODE_LOCAL_TEST.md)。

## デプロイ構成

- **定義（コントロールプレーン）**: Konnect UI 上で行う。
- **実行（データプレーン）**: ローカル Kubernetes（**Minikube、準備済み**）上に Kong DP と
  Context Mesh コンポーネント（Kong Operator / MCP Server Pod 等）をデプロイ。

## ドキュメント規約

- **ダイアグラムは Mermaid ではなく [Archify](https://github.com/tt-a1i/archify) で作成する**
  （2026-09-10、Obsidian Vault側 Archify導入Projectの方針転換に伴い全図をMermaidから移行済み。
  ASCII アートも使わない）。各図はソース（JSON IR）・生成HTML（インタラクティブ版）・
  埋め込み用PNGの3点セットを `docs/assets/diagrams/` に置き、Markdown本文にはPNGを埋め込んだ上で
  `picketfence-labs/diagrams`（GitHub Pages）でホストしたインタラクティブ版へリンクする
  （既存の図・Markdownの書き方を実例として参照）。新規追加・既存図の更新もこの形式に従うこと。

## 役割分担 / 進め方

- **Konnect UI 上の作業は Shinichi（ユーザー）が確認しながら進める。** エージェントは
  Konnect UI を直接操作しない。UI 側で必要な操作は手順として提示し、確認を仰ぐこと。
- ローカル（Minikube / OpenAPI spec / 生成コード / サンプル API）側はエージェントが実装可。
- 外部サービスへの公開・不可逆操作は事前確認する。
- 本リポジトリは Obsidian Vault 側の `01-Projects/2026-09_konnect-code-mode-mcp` Project
  （ハーネス整備担当）と、本リポジトリで実装を進める開発セッションの両方が触る
  **オーケストレーション型**。設計判断・進め方の背景は Vault 側 Project、
  実装知見（ADR/troubleshooting-log）は本リポジトリ側に残す、という役割分担。
- **利用者個人の Claude Code（CLI）からデモへ継続的に接続する設定
  （`claude mcp add --scope user`等）は Obsidian Vault セッション側の責務**（2026-09-04、
  利用者の判断。本リポジトリの開発セッションのスコープ外）。開発セッションは Chat UI
  （[ADR-0004](decisions/0004-chat-ui-tech-stack.md)）の実装に専念してよい。

## エスカレーション条件・完了報告フォーマット

以下に該当する操作は、実行前に必ず確認を取る（Triage相当）:
1. Konnect テナントへの不可逆・破壊的操作（Control Plane 削除、DataPlane の破壊的再作成等）
2. 継続的にコストが発生する操作（新規 Konnect Control Plane の作成、DataPlane のスケールアップ等）
3. Kong Operator の image tag 変更（[ADR-0005](decisions/0005-kong-operator-image-tag-upgrade.md)
   で`20260904`へ更新済み。以後の変更も本番相当の判断が変わるため事前確認が必要）
4. 複数の妥当な選択肢がある設計判断（[docs/decisions/](decisions/) に ADR を追加する前に、
   選択肢・判断基準を提示して確認を取る）
5. スコープ逸脱・機密情報の扱いに確信が持てない場合

以下は確認不要で進めてよい（Draft相当。事後の通常 PR レビューは維持）:
- 読み取り専用の調査・確認（`kubectl get/describe/logs`、`helm list/status`等）
- 既に合意されたスコープ内の実装（設計方針の変更を伴わないもの）
- ローカル Minikube 環境内に閉じた変更（`mock-api`のコード、K8sマニフェスト等）

**完了報告フォーマット**（タスク完了時）:
1. 何を実施したか（サマリ）
2. どう検証したか（`kubectl`/`curl`の実行結果等、実際に確認した事実）
3. 指示から逸脱した判断とその理由（あれば）
4. 未解決・持ち越しの論点
5. CLAUDE.md・権限設定・ドキュメント自体に感じた摩擦・改善提案（無ければ「特になし」）
   → いずれも [docs/troubleshooting-log.md](../testing/troubleshooting-log.md) か PR 本文に書く

想定通りに動かなかったことは、その場で [docs/troubleshooting-log.md](../testing/troubleshooting-log.md)
に追記する（後からまとめて思い出さない）。複数の妥当な選択肢がある判断は
[docs/decisions/](decisions/) に ADR として記録する（決定前に選択肢・判断基準を埋める）。

## ブランチ・PRワークフロー（2026-09-04導入。`main`はbranch protection有効）

`main`への直接pushは不可（`enforce_admins: true`、PR必須、レビュー必須数0）。
`git checkout -b <branch>` → 実装・検証 → `docs/testing/troubleshooting-log.md`に都度追記 →
`git push -u origin <branch>` → `gh pr create` → （動作確認後）`gh pr merge --squash --delete-branch`
→ `git checkout main && git pull`。PR descriptionには何を・なぜ・どう検証したかを書く。

## ローカル参照ホワイトリスト

`.claude/settings.json`の`permissions.additionalDirectories`で、以下の参照専用ローカルリポジトリ
への読み取りアクセスを許可している（**編集しない**。upstream の一次情報源として参照するのみ）:
- `~/LOCAL_REPO/context-mesh`（`kong-gateway/context-mesh`。Code Mode / oas-to-python の実装詳細）
- `~/LOCAL_REPO/kong-operator`（Kong Operator 本体。`MCPServer`/`MCPServerDataPlane` CRD実装）

## 技術スタック / 主要コンポーネント

- **oas-to-python** (Go): OpenAPI 3.0 → FastMCP(Python) 生成器。`--code-mode` で Code Mode 化。
- **FastMCP** 生成サーバーのランタイム。ローカル検証は最新 `fastmcp[code-mode]==3.4.2`
  + `requests==2.34.2`（`oas-to-python` の `runtime-requirements.txt` 自体は `3.3.1` ピン留め）。
- **init-container** (shell): CP の `/code` から生成 Python を取得。
- **mcp-server-runner**: 共有ボリューム上の `app.py` を起動。
- **Kong Operator**: `--feature-gates=mcp-server` で MCPServer CRD を扱う。
- **Kong Gateway** (hybrid mode) + **Konnect Control Plane**。

## 主要な制約 / 注意点

- **ローカル検証は FastMCP 最新版 `3.4.2` 前提**（`max_tool_calls` は v3.4.0 導入）。
  ⚠️ ただし `oas-to-python` の `runtime-requirements.txt` は `fastmcp==3.3.1` をピン留め
  （3.3.1 には `max_tool_calls` が無く、渡すと `TypeError`）。使う版で挙動が変わる点に注意。
- **`max_tool_calls`（3.4.x 既定 50）**: 正規化 API のため想定クエリは ~100 回呼ぶ → 既定 50 超過。
  生成 `app.py` の `CodeMode(...)` に `max_tool_calls=200`（または `None`）を追加（CLI フラグは無い）。
- **サンドボックス時間**: `MontySandboxProvider` の既定は `max_duration_secs=10` / `max_memory=50MB`
  （oas-to-python 生成コード）。メモリは 12,000 件 ≈ 1.1MB で収まるが、100 回の HTTP が実行時間に
  含まれるため時間超過に注意。超えたら生成 `app.py` の `MontySandboxProvider(limits=...)` を引き上げる。
- 生成ツールは list レスポンスを `{"results": [...]}` で包む（加工コードで参照するキー）。
- egress ガードにより、サンドボックス内コードは設定した upstream origin 以外へ通信不可。
- 認証は接続ヘッダー（`X-Upstream-Api-Key`/`X-Upstream-Bearer-Token`）推奨＝モデルに秘匿情報を見せない。
- Claude Code は array/object の MCP ツール引数を JSON 文字列化することがある既知不具合あり
  （`context-mesh/oas-to-python/docs/ProductDemo.md`）。引数は極力単純に。
- `mcp-translator` は On Hold。今回は使わない。

## リポジトリ構成（本リポジトリ）

| パス | 内容 |
|---|---|
| `README.md` | リポジトリの趣旨・構成・全体像 |
| `docs/testing/INSTRUCTIONS.md` | デモ検証手順（デプロイ後の疎通・クエリ・Top5 / トークン削減の確認） |
| `docs/testing/setup/local-runtime/README.md` | Minikube デプロイ手順（mock-api） |
| `docs/development/history/CODE_MODE.md` | Context Mesh / Code Mode 調査メモ・アーキテクチャ・実装方針 |
| `docs/testing/code-mode/CODE_MODE_LOCAL_TEST.md` | デモ設計 + ローカル単体検証手順（通常は実施不要） |
| `mock-api/` | デモ用モック API（気温）+ テストデータ + OpenAPI spec |
| `mock-api/generate_data.py` | テストデータ生成器（決定論的、cities/temperatures を出力） |
| `mock-api/data/cities.json` | 生成済み 100 都市 |
| `mock-api/data/temperatures.json` | 生成済み 12,000 気温レコード |
| `mock-api/server.py` | FastAPI モック API（`/cities`, `/cities/{id}`, `/temperatures`） |
| `mock-api/openapi.json` | OpenAPI 3.0.3 spec（`oas-to-python` 用 / Konnect 登録用） |
| `mock-api/Dockerfile` | mock-api コンテナイメージ定義 |
| `deploy/mock-api/` | mock-api の K8s マニフェスト（Namespace/Deployment/Service ClusterIP） |
| `deploy/kong/` | mock-api / chat-ui を Kong DP 経由でも公開する KongService/KongRoute（`/mock-api`・`/chat-ui`） |
| `deploy/kong-operator/` | Kong Operator インストール + Konnect Control Plane/DataPlane 接続手順（一本化済み） |
| `chat-ui/` | Chat UI（Next.js + Vercel AI SDK + `@ai-sdk/mcp`。Gemini接続、ADR-0004） |
| `deploy/chat-ui/` | Chat UI の K8s マニフェスト（Namespace demo/Deployment/Service ClusterIP） |
| `docs/testing/setup/observability/README.md` | ログ基盤（Grafana Loki + Promtail）デプロイ手順（ADR-0006） |
| `docs/development/design-brief.md` | 基本設計（現在＋将来の要件・アーキテクチャ・優先順位。本ファイルの上位情報源） |
| `docs/development/decisions/` | ADR（判断ポイントの記録） |
| `docs/testing/troubleshooting-log.md` | 想定通りに動かなかったことの記録 |

今後追加予定: 生成 FastMCP サーバー。

## 未確定事項（要確認）

以下3件は Obsidian Vault 側の既存知見・社内SE手順書により**解決済み**（2026-09-04、Design Brief
レビューで判明。単に本ファイルへの反映が漏れていた）:
- ~~Konnect UI で Code Mode を有効化する手段の有無~~ → **解決**: トグル自体が存在しない。
  Code Mode は常時有効（Control Plane 側で `codeMode: true` がハードコード）
- ~~現テナントで MCP Composer / Context Mesh が利用可能か~~ → **解決**: 利用者の
  `hashi-sandbox` テナントで実際に稼働中（Analytics 実データあり）。一般 GA は2026年9〜10月予定
- ~~Minikube 上の Kong Operator への `mcp-server` feature gate 投入手順~~ → **解決**:
  `helm upgrade --install kong-operator kong/kong-operator --set env.FEATURE_GATES=mcp-server
  --set env.ENABLE_CONTROLLER_KONNECT=true`（社内SE手順書 `Kong Operator Context Mesh - SE's.md`
  参照。手順自体は[deploy/kong-operator/README.md](../testing/setup/kong-operator/README.md)へ取り込み済み）

以下3件は2026-09-04の開発セッションで**解決済み**:
- ~~Kong Operator の image tag アップグレード検証~~ → **解決**: `20260904`へアップグレードし
  ステータス確認不可バグの解消を確認（[ADR-0005](decisions/0005-kong-operator-image-tag-upgrade.md)）
- ~~実運用手順の本リポジトリへの一本化~~ → **解決**: Kong Operatorインストール・Konnect
  Control Plane/DataPlane接続手順を[deploy/kong-operator/](../testing/setup/kong-operator/README.md)へ
  取り込み済み（`~/LOCAL_REPO/context-mesh`への依存を解消。詳細:
  [ADR-0003](decisions/0003-repo-consolidation.md)）
- ~~現在 Konnect が実運用で使用している FastMCP のバージョン（3.3.1 or 3.4.x）~~ → **解決**:
  既存のMCP Server（`world-monthly-temperature`）にJSON-RPC `initialize`で直接ハンドシェイクし、
  `serverInfo.version`が`3.3.1`であることを確認（`oas-to-python`の`runtime-requirements.txt`
  ピン留めと一致）。詳細: [design-brief.md 検証ログ](design-brief.md)

## 参照

- 調査メモ: [CODE_MODE.md](history/CODE_MODE.md)
- 上流リポジトリ: <https://github.com/kong-gateway/context-mesh>
- FastMCP Code Mode: <https://gofastmcp.com/servers/transforms/code-mode>
