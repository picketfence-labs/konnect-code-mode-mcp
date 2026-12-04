# Kubernetesの目標配置とimage契約

> English: [kubernetes-target.en.md](kubernetes-target.en.md)

2026-12-03の本人指定で、専用AI Gatewayと業務Agentの配置先をMinikubeへ固定しました。本書はP2/P4の配備契約です。12/4に専用AI Gateway CP/DPを配備・接続確認しました。Guideのimage/Podは未作成です。現在地は[STATUS](../testing/STATUS.md)、全体像は[ARCHITECTURE](../ARCHITECTURE.md#2つのgatewayとkubernetesの配置)を参照します。

2026-12-03に利用者が2DP構成を承認しました。DP1は標準Gateway3.15、DP2は専用AI Gateway2.3.3です。両Guideも同じクラスタの別Deployment/Serviceとし、自作imageはghcr digest固定です。[決定と影響](decisions/0010-two-dataplanes-kubernetes.md)を参照してください。構成承認は配備・実通信の合格を意味しません。

## 配置とwriter

| 対象 | namespace / Kubernetes資源 | imageとwriter |
|---|---|---|
| 標準Gateway 3.15 | 既存`default` / Operator管理DataPlaneとService | 公式Kong Gateway image。既存Kong Operatorが唯一のruntime writer |
| 専用AI Gateway 2.3.3 | `agent-mcp-e2e-demo` / DeploymentとClusterIP Service | 公式`kong/kong-ai-gateway:2.3.3`をP1実証digestへ固定。runtime manifestは本repo、AI entity/Policy/Modelはkongctl |
| Insurance Guide | `agent-mcp-e2e-demo` / 独立DeploymentとClusterIP Service | 自作sourceを本repoで管理。ghcr imageをbuild/push後にdigest固定 |
| Weather Guide | 同上、Insuranceとは別のDeployment/Service | 同上。相互のPod selectorを混ぜない |
| Chat UI | 既存`demo` / chat-ui Deployment | 現行0.4.0を基準にA2A対応版をbuild。自作imageはghcrを利用可能 |
| Context Mesh生成MCP | 既存`default` / Kong Operator生成workload | 生成app.pyとrunnerを手編集しない。SDK注入はlabel/namespace限定 |
| 業務API・観測 | 既存`insurance`/`demo`/`observability`と専用追加資源 | 既存資源を保全し、担当manifest/Helm writerに従う |

配置がKubernetesであることと、すべての資源をKong Operatorへ渡すことは別です。AI entityのkongctlとOperatorのAI設定controllerを同じ資源へ二重適用しません。公式のAIGatewayDataPlane経路はKubernetes対応の根拠ですが、本repoの既存writerを変更する自動的な理由にはしません。

## ghcr imageの供給

- Insurance/Weather Guideの自作imageはghcrへ置きます。候補名は `ghcr.io/picketfence-labs/konnect-code-mode-mcp-insurance-guide` と `ghcr.io/picketfence-labs/konnect-code-mode-mcp-weather-guide`。これは予約方針であり、現在pullできる完成imageではありません。
- source commitとbuild tagを対応づけ、配備には検証済みdigestを使います。`latest`を実証版の代わりにしません。
- Kongの公式Gateway imageを無断でghcrへ複製しません。ghcrの指定は自作Agent/UI imageの供給先です。
- registry packageの公開範囲・既存push/pull権限を実装時に照合します。Secret値をGit、README、build context、ブラウザbundleへ入れません。runtime認証はKubernetes Secret参照で供給します。

## 経路と段階的な配備

1. P2: 既存Minikube/Operator/CRDの対象・版・切戻しをpreviewし、専用AI GatewayをKubernetesのDeployment/Serviceとして準備する。共有開発用Docker Gatewayや他のCodex/Claude経路は移設対象にしない。
2. P3: 両Gateway、UI、Guide、MCP/APIのlog/OTLPを収集する。namespace/labelとログ保護を限定し、欠測/切捨て/retentionを確認する。
3. P4: 両Guideのsourceを実装し、ghcrへbuild/push、digestをDeploymentへ指定する。readiness/healthを先に確認し、Chat UI→専用AI GatewayのA2A入口→Guide→標準Gateway→Context Mesh→API/MCPを結合する。
4. P5: 実モデル・guardの送信/費用条件を満たしてからKongAI、Sanitizer/LakeraとGemini→Opus→Geminiを受け入れる。LLM呼出しをwrapper段で重複課金計上しない。
5. P6: 一つのChat UIで依頼・委譲先・進行・結果・拒否/障害を実演し、同じrunの本文/実parent trace/costへ辿る。停止・再開・専用資源の切戻しを確認する。

Kubernetes内のA2A/LLM/MCP/APIはService DNSで接続し、Pod内localhostを別workloadの接続先にしません。3段guardのlocal hopは同じAI Gateway内の論理段として扱い、3台のGatewayが必要という意味にしません。ブラウザは標準GatewayのUI入口を使い、Pod向けのService DNSを直接開きません。

## 製品対応と未実証

Context MeshはKong Operator付きKong Gateway control planeを配置先とします。AI Gateway 2.xのAI MCP Serverとの機能差やCode Modeの有無は[公式Context Mesh](https://developer.konghq.com/context-mesh/)を参照します。[公式Kubernetes配備](https://developer.konghq.com/operator/get-started/ai-gateway/deploy/)はKonnect接続時のAI Gateway対応を示します。オンプレcontrol planeへ切り替えません。

単一DPなら標準Gateway 3.xのAIプラグイン構成を再検討できますが、今回の2.x entity/Policy/モデル/Cost Managementと同等であることは未実証です。本人指定の2.3系列を維持し、今回は2DPを同じクラスタへ置きます。標準Gateway3.15、AI Gateway2.3.3、Operator2.4.0/chart1.5.0の固定候補を、後段で互換・image・CRDごとに検証します。公式例の3.16やrapid版へ自動変更しません。
