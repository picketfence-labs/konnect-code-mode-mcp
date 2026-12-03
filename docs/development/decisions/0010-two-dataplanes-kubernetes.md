# 0010. 2DPを同じKubernetesへ配置する

> English: [0010-two-dataplanes-kubernetes.en.md](0010-two-dataplanes-kubernetes.en.md)

- 日付: 2026-12-03
- 状態: Accepted。利用者が2DP構成を明示承認。
- 適用範囲: Agent MCP End-to-Endデモの採用構成。配備完了・全E2E受入とは別。

## 目的と判断

一つのChat UIからGuideへA2A委譲し、Context Mesh経由のAPI/MCP、LLM保護、費用、本文ログとtraceを実演する。Kong Gatewayと独立AI Gatewayの管理モデルを分け、確認済みのContext Mesh配備経路を維持する。

| 要素 | 配置と役割 | 唯一のwriter |
|---|---|---|
| DP1: Kong Gateway3.15 | 同じMinikubeの既存default。Context Mesh MCP入口、Weather MCP Proxy、既存UI/API入口 | Kong Operator |
| DP2: AI Gateway2.3.3 | 専用agent-mcp-e2e-demo。A2A入口とLLM保護/モデル切替/費用帰属 | runtimeはrepo manifest、AI entity/Policy/Modelはkongctl |
| Insurance/Weather Guide | 専用namespaceの別Deployment/Service。ghcrの自作imageをdigest固定 | repo source/manifest |
| Context Mesh生成MCP | DP1とは別Pod。FastMCP/Code Mode、API Sourceとremote MCP Source | Konnect生成とKong Operator。生成app.pyは手編集しない |
| UI/API/観測 | 同じMinikube。UIはdemo、APIは既存namespace、観測は既存observability等 | 各repo manifest/Helm。SDK注入はlabel/namespace限定OTel Operator |

Konnect、KongAI、Lakeraはクラスタ外。共有開発用Docker Gatewayは移設せず、他の利用経路を保全する。3段guardはDP2内の論理Routeで、3台のGatewayを意味しない。

## 選択肢と理由

2DPを採用する。単一Gatewayへの直接配備は対象版での管理・生成・公開・Code Modeの同等性が未受入。標準Gateway3.xのAIプラグインへ統一する案も、2.x entity/Policy/Model/Cost Managementの管理契約を変更するため採用しない。単一の外部入口と物理1DPを区別し、未実証の前段MCP転送を必須経路へ追加しない。

これはこのデモの選択であり、単一DPの技術的不可能性や全製品版の対応範囲を断定するものではない。公開上の根拠は[Context Mesh](https://developer.konghq.com/context-mesh/)と[AI GatewayのKubernetes配置](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/)を参照。

## 変更と影響

専用DP2とGuideのDeployment/Service、ghcr buildとdigest管理を追加する。両DPは別の管理対象・endpoint・認証供給・log/trace観測点となる。Pod間通信にはService DNSを使い、ブラウザに内部DNSや秘密を渡さない。Model切替はAgentの接続契約を固定し、kongctlでDP2のprovider/targetを変更する。

## 段階と受入

1. P2: 既存資源を保全し、Operator/CRDと専用DP2の固定版・差分・Secret参照・readiness・切戻しを確認。
2. P3: DP1/DP2/各アプリの保護した本文とOTLPをLoki/Tempoへ接続。欠測・切捨て・保持期間を確認。
3. P4: ghcr imageを固定しGuideを配備。Chat UI→DP2→Guide→DP1→Context Mesh→API/MCPのA2A/MCP/HTTPを結合。
4. P5/P6: 実guard・モデル利用条件を満たし、Gemini→Opus→Gemini、cost重複排除、実parentのE2E trace、拒否/障害、利用者の台本再実行を受入。

構成承認だけでG1の残受入や全段階を完了扱いにしない。各段階の共有適用・送信・費用・認証の既存条件は維持する。詳細は[Kubernetes契約](../kubernetes-target.md)と[STATUS](../../testing/STATUS.md)。版はGateway3.15、AI Gateway2.3.3、Operator2.4.0/chart1.5.0を基準とし、公式例の3.16やrapidへ自動変更しない。

## 戻し方

専用DP2/Guideの直前image・manifest・entity宣言へ戻し、DP1・旧MCP/API/UIと共有Docker経路を保全する。旧登録の撤去と新経路の受入を分ける。CRD/storageのrollbackはHelm rollbackだけで済むと仮定しない。
