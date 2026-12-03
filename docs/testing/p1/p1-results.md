# P1実測と構成判断（2026-12-01）

> English: [p1-results.en.md](p1-results.en.md)

> 現在の提供状況は[STATUS](../STATUS.md)を先に参照してください。以下は実測時点ごとの履歴で、過去の未導入/未実証を現在の状態としません。

P1のローカル成立性確認後、12/2に採用済み構成の実cluster canaryを実施した。SDK admission注入・実生成MCP→API→OTLPのparent連結と標準Weather Proxyは確認済み。Konnect Sourceの実登録が残り、G1は未受入。
デモ用KongAIモデルとLakera SaaSの呼出しは0件。旧Deployment/Serviceは直接変更せず、共有標準CPへ専用Proxyの4CRを追加した。元Minikubeの復旧と追加Operatorは後述の記録を参照する。

12/2本人が推奨構成を採用し、限定canaryへ進むと回答した。以下の判断待ちは回答前の履歴として扱い、追加Operator・標準MCP Proxy・3段guardでP1残確認を進める。実証前にG1を閉じない。

## 実証した範囲

| 論点 | 実測 | 未実証 |
|---|---|---|
| D1 API/MCP Source混在 | Gateway3.15.0.1の通常ai-mcp-proxyを通し、Context Mesh生成fixtureと同じFastMCPProxy/mount/CodeMode構成でAPI＋remote MCPを呼出し。直接接続と同じTokyo/17.2を取得 | Konnect Source/MCP Serverの実登録、正式対応境界、実Weather/Insuranceの集計 |
| D2 方向別Sanitizer→Lakera | AI Gateway2.3.3の実Plugin＋local protocol stubs。default/access ordering/3段経路を比較し計25 case。3段経路の8受入caseはstatus・到達/非到達・PII・順序を満たした | Konnect AI Policy APIでの宣言、実Sanitizer/Lakera classifier、sink保護、streaming、3hopのcost帰属 |
| D3 MCP→API trace | FastMCP3.3.1＋OTel1.42.1、FastMCP3.4.11＋OTel1.45.1で各2run。_meta→MCP→requests client→API serverの同一traceと実parentを確認。header-only対照は要求traceへ繋がらない | admission注入、Alpine/muslの注入image互換、OTLP/Tempo、Agent/A2A/LLMまでの全経路 |

最終判定はsummary.json (`docs/testing/evidence/e2e-p1-2026-12-01/summary.json`, local receipt)。一次証拠は
D1 (`docs/testing/evidence/e2e-p1-2026-12-01/sources-gateway315-01.json`, local receipt)、
D2 (`docs/testing/evidence/e2e-p1-2026-12-01/gateway-probe-06.json`, local receipt)、
Weather trace (`docs/testing/evidence/e2e-p1-2026-12-01/trace-weather-01.json`, local receipt)、
Insurance runtime trace (`docs/testing/evidence/e2e-p1-2026-12-01/trace-insurance-01.json`, local receipt)。
traceの「Insurance」はruntime版の対照であり、実Insurance APIの検証ではない。
上記runのcontainer/networkはcleanup receiptとowner label検索の両方で残存0を確認した。

## 推奨する構成と影響

| 変更 | 推奨と理由 | 影響・次の受入 |
|---|---|---|
| Weather Proxy | AI Gateway MCP entityへ登録する経路を避け、標準Gateway3.15の通常MCP Proxyをremote Source候補にする。RuntimeのAPI/MCP混在は成立 | Source制約を免除したとはしない。専用名のSource/MCP ServerとProxy routeをpreviewし、実登録・1 Tool往復をP1残確認で閉じる |
| PIIとLakera | 専用AI Gatewayで入力Sanitizer→Lakera→出力Sanitizerの3論理段を分ける。入力は外側、出力は内側からSanitizerを先に通す | LLM upstreamは1回、local Gateway hopは3回。追加2hopの遅延とusage/cost重複を受入に加える。Guard用2段の価格/帰属を分離し、実provider分の金額を一度だけ計上することを後段で実証。Agent入口は固定し、KongAI切替対象はprovider接続段に限定 |
| 生成MCPのSDK起動 | OpenTelemetry Operatorによるlabel限定のPython注入を候補にする。生成app.pyや既存runnerを直接変更しない | 新しい共有CRD/RBAC/webhookが必要。固定chartをrenderしたが未導入。採用判断後に新シナリオ用MCP/API canaryで注入を検証し、既存Weather/Insurance Podをrestartしない |

入力access orderingだけではOUTPUTのLakera先行を変えられなかった。Policy配列順や未公開ordering fieldは使わない。
3段経路はbuffered応答の候補であり、真の逐次SSEと同じ保証を付けない。
今回の結果は本実装・最終受入のPASSではない。

## 追加Operatorの具体preview

preview inventory (`docs/testing/evidence/e2e-p1-2026-12-01/otel-injection-preview.json`, local receipt)と
[review用values](../../../tests/e2e/p1/otel-operator-preview-values.yaml)を保存した。
候補はOpenTelemetry Operator0.164.0 / Helm chart0.130.0。
chart renderは18 objects（テストPod2を含む）。CRD4、ClusterRole2、ClusterRoleBinding1、Mutating/ValidatingWebhookConfiguration各1を含む。
専用NamespaceとInstrumentation CRは別途必要。controllerのrequestは100m CPU/128Mi、limitは500m/256Mi。
追加のKonnect契約や月額サービスは作らない。既存ローカルclusterの資源負担は増える。

Pod mutationはnamespace `default` / `agent-mcp-e2e-demo`のうち
`demo.konghq.com/project=agent-mcp-e2e-demo`を持つPodに限定する。
Pod webhookはfailurePolicy=Ignoreとし、注入に失敗したcanaryはtrace受入で不合格にする。
CRD/RBACはcluster scopeのままなので「namespace内だけの変更」と説明しない。
Python注入image/digest、OTel版、対象container名、Alpine runnerのmusl指定、重複計装はpilotで固定する。
collector/Tempoへの出口は既存計画P3で追加する。

戻す時は新シナリオの注入annotation/labelを外して対象Podだけ再作成し、追加Operatorを停止/削除する。
CRDはHelm rollbackで戻るとはせず、残るCRと所有者を確認するまで削除しない。
Kong Operator2.4.0更新とは別の共有変更であり、このpreviewの保存を導入許可としない。

## 進め方と判断点

1. 本人が3段native guardと追加OpenTelemetry Operatorの構成差を判断する。追加Operatorを避けるなら、repo管理runner/専用Deployment案と部分trace案を比較する。
2. 採用後、Codexが対象を限定したSource/Proxy、SDK注入canaryの実差分・停止方法を揃える。Konnect UIの実操作は既存契約どおり本人が担当し、API writerへ変更するなら別途明示する。
3. P1残確認としてSource実登録/1 Tool往復と生成MCPのSDK注入を実証し、path/writer・保証範囲・残見積を凍結する。初期見込は残確認1–3h、結果に応じ再見積。P1全体4hの上限は維持する。
4. G1受入後に#219のP2へ進む。共有Kong Operator/CRDの更新や本環境の一括変更へ先に進まない。

## 再実行と試行履歴

再実行には専用venvを使い、FastMCP/OTelの版をtrace証拠と合わせる。
Gateway probeは既存imageだけを使い、実行ごとの名前とowner labelで作った資源だけを削除する。
`--keep-for-runtime-probe`を使った場合はsources probeまで同じ実行で完了し、cleanup receiptを確認する。
要求/応答の元PIIとcredentialは証拠へ保存せず、stubは検出有無・順序だけを記録する。

- gateway-probe-01〜03: Docker Desktopのinternal networkではhost portが公開されず未実行。全作成資源を削除。専用bridge/masquerade無効/loopback公開へ変更して解消。
- gateway-probe-04: 2.3.3ではai-proxyが有効でなく、config受理が失敗。ai-proxy-advancedへ修正。試験未実行をPASSに含めない。
- sources-probe-01: 既定HTTPS routeへのHTTP接続が426。ローカルfixture routeだけHTTPを明示して解消。
- sources-probe-02: 通信と混在実行は成功したが、非構造化MCP結果のdata=Noneを比較して判定失敗。content textを正規化し、標準Gateway3.15で再実行して一致。
- gateway-probe-06: 25 caseの最終実測。3段経路の8受入caseがoffline評価でも合格。

既存の未commit `docs/testing/troubleshooting-log.md`は他writerの差分を保持するため追記せず、この試行履歴へ分離した。

## 12月2日追補: 公式musl payloadとrunnerの互換

共有構成の回答待ちに、独立したローカル試験を追加した。
注入互換の証拠 (`docs/testing/evidence/e2e-p1-2026-12-02/injected-runner-01.json`, local receipt)と
[probe](../../../tests/e2e/p1/injection_probe.py)を参照する。
公式Python注入image `0.66b2-6`（digest `077d9a66387e611aaa1a2165c987cd0935dfe23a309722d257bb5edad6f6a94c`）の
`/autoinstrumentation-musl`を、未変更のrunner0.5.0/0.10.0へread-onlyで供給した。
既存entrypointと`MCP_SERVER_PATH`を使い、PythonのsitecustomizeによるSDK先行初期化を確認した。

両方でSDK1.45.2、requests計装、native FastMCP span4件と親子連結、Tool結果が合格。
runner0.5.0はPython3.12.13/FastMCP3.3.1、0.10.0はPython3.14.9/FastMCP3.4.11だった。
各runnerと注入imageのdigestは証拠へ固定した。containerはnetworkなし、credentialなしで実行し、終了時に削除した。
これはLinux/arm64 muslでのstartup模擬であり、Kubernetes webhook動作やOTLP到達のPASSには含めない。

同日のread-only照合では、現在のkubeconfigに既知の`minikube` contextがなく、current-contextも未設定だった。
cluster自体が削除されたとは断定しない。別のdesktop/EKS contextへの切替やkubeconfig変更はしていない。
その後、本人の採用回答とprofile残存照合を受け、次の実cluster確認へ進んだ。

## 12月2日追補: 採用後の実cluster canary

- 元profile/containerを再利用し、K8s v1.35.1/4CPU/12GiBを復旧。startが付けたcurrent-context値だけを元の未設定へ戻し、以後は明示contextを使用した。旧API100都市/12,000件と旧2MCPの4meta-toolを前後で確認した。
- 固定Operator0.164.0/chart0.130.0を導入。Project label付き3PodのSDK注入と、同じannotationでもlabelなしPodには注入しないserver dry-run負対照を確認した。
- 実生成MCPと同じinit/runner/PAT Secret参照を使う新Pod、同じProduct imageの新API Pod、metadata-only OTLP sinkで2runの実parentを確認。生成app.pyは元Podとhash一致。旧Serviceのendpointにcanaryは混入していない。
- `cluster-trace-01.json`の2run目はAPI spanだけの到着で読み取りを終え、MCPのBSP到着を取りこぼした。同じtraceの再読で親client到着を確認し、全parentを待つよう修正。`cluster-trace-02.json`は両run合格。headerとMCP _metaを両方供給した検証で、Agent/A2A/LLM/Tempoまでは含めない。
- 標準ProxyのService/Route/PluginBindingはProgrammed。Source付き実Tool名をdiscoveryから選び、直接/Proxyとも10件・平均11.09℃でfixture goldenと一致した。初回は旧い無修飾Tool名の固定呼出しで失敗し、修正履歴を保持した。新Proxy試験はredirectを追っていない。
- SDK試験用8資源はownerを確認して削除済み。sinkの30秒graceとCLI wait境界は45秒待機へ修正し、SIGTERM handler追加後のlocal stopはexit0/0.493秒で確認。追加Operator/CRDsと登録用Proxy4CRは保持する。

実環境receiptはpublic repoから除外し、private Projectのruntime-receiptsへbyte一致で保存した。再利用コードと入力templateだけを公開候補にする。Source UI登録はprivate Projectの本人作業へ接続し、登録後の混在1往復はactive15–30分以内を目安に判定する。P1全体4hの上限は維持する。
