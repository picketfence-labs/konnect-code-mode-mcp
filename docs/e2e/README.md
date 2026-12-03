# Agent MCP End-to-End拡張の開発入口

> English: [README.en.md](README.en.md)

このページは開発・検証担当向けです。デモ利用者はrepoの[README](../../README.md)→[構成](../ARCHITECTURE.md)→[台本](../DEMO.md)から読みます。現在の状態・版は[STATUS](../STATUS.md)へ集約します。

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
2. [構成](../ARCHITECTURE.md)と[ADR0009](../decisions/0009-agent-mcp-e2e-canary-architecture.md)で境界を確認する。
3. [P1結果](p1-results.md)の履歴と限定範囲を読む。
4. Source登録は[template](konnect-source-registration.md)のplaceholderを自分の環境へ置き換え、管理者がUIで実施する。
5. [検証ガイド](../TESTING.md)に従い、対象だけを再実行して証拠とcleanupを残す。

実環境receipt・credential・具体管理IDは公開repoへ入れません。旧probeで成功した区間を、本実装や実SaaS・全E2Eの合格へ繰り上げません。新規Provider送信、共有更新、停止/撤去は対象とowner・終了条件を確認して実施します。

