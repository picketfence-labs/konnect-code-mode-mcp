# Agent MCP End-to-End拡張の開発入口

> English: [README.en.md](README.en.md)

このページは開発・検証担当向けです。デモ利用者はrepoの[README](../../../README.md)→[構成](../../ARCHITECTURE.md)→[台本](../../DEMO.md)から読みます。現在の状態・版は[STATUS](../STATUS.md)へ集約します。

役割の現行説明は[構成の対応表](../../ARCHITECTURE.md#役割とkonnect登録名の対応)を参照します。Chat UIが対話・委譲、Insurance Guide／Weather Guideが業務別の委譲先です。必要なUI改変・Agent追加は許容し、UX・通信方式・観測・実演で受け入れます。

P2/P4の目標配置は[Kubernetes配備契約](../../development/kubernetes-target.md)へ固定しました。標準Gateway3.15とAI Gateway2.3.3、両Guideは同じMinikube内、自作Guide imageはghcrを使います。P1成功と本配置済みを混同しません。

## 拡張の契約

UI Agentから別プロセスAgentへA2Aで委譲し、Context MeshのAPI＋remote MCP Sourceを使います。標準GatewayのWeather Proxy、AI Gateway2.3.3の方向別3段guard、KongAI供給モデル、Loki/Tempo/Alloy、固定Agentでのkongctlモデル切替を対象にします。既存Weather/Insuranceと他writer差分を保持します。

## 先行確認の3論点

| 論点 | 確認すること | 参照 |
|---|---|---|
| Proxy Source | 直接/Proxyのschema・結果一致と実Source登録 | [登録template](konnect-source-registration.md) |
| Guard順序 | INPUT/OUTPUT両方でSanitizer先行、拒否/障害、buffered範囲 | [P1結果](p1-results.md) |
| Trace | MCP _metaとHTTPの実parent、生成code無変更、SDK admission | [P1結果](p1-results.md) |

## 読む順と証拠

1. [STATUS](../STATUS.md)で採用/実証/未実施を確認する。
2. [構成](../../ARCHITECTURE.md)と[ADR0009](../../development/decisions/0009-agent-mcp-e2e-canary-architecture.md)で境界を確認する。
3. [P1結果](p1-results.md)の履歴と限定範囲を読む。
4. Source登録は[template](konnect-source-registration.md)のplaceholderを自分の環境へ置き換え、管理者がUIで実施する。
5. [検証ガイド](../README.md)に従い、対象だけを再実行して証拠とcleanupを残す。

実環境receipt・credential・具体管理IDは公開repoへ入れません。旧probeで成功した区間を、本実装や実SaaS・全E2Eの合格へ繰り上げません。新規Provider送信、共有更新、停止/撤去は対象とowner・終了条件を確認して実施します。

## 混在Sourceの読取往復を再確認する

P1の専用Serverは実登録済みです。通常の登録手順は管理者UIを使いますが、12/3の実証では限定bootstrap scriptからAPIで作成しました。この実績を、今後の共有Sourceを自動変更する許可にはしません。

既存Minikubeとlocalhost入口が使える状態で、repoルートから次を実行します。別環境では `MCP_URL` を自分のローカル混在MCP endpointへ置き換えます。

```bash
MCP_URL=http://localhost/mcp/agent-mcp-e2e-p1-mixed node tests/e2e/p1/mixed_source_probe.mjs
```

probeはdiscoveryでSource付きの名前を取得し、Product APIのhealth GETとWeatherの1都市・3月集計だけを実行します。fixtureから独立計算した10件・平均11.09℃と一致すると `pass: true`、終了code 0になります。LLM/Lakera、書込API、資源作成・削除を呼びません。結果の保証範囲はProduct healthと1都市で、Insurance 6 API全体やA2A/Tempoではありません。

Conversion Listener2件は本repoの管理namespaceへ移管済みですが、収容先は共有AI Gatewayのままです。Context Meshの新混在endpointへの移行と、旧URLの廃止は区別します。現在の状態は[実地検証](../evidence/live-2026-12-03/README.md)から確認できます。
