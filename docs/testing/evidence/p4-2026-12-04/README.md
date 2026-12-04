# P4 protocol canaryの直接・Gateway越しの結果

> English: [README.en.md](README.en.md)

これはモデル応答を実証する試験ではなく、2つのGuideのA2A契約を固定する結果です。[P4手順](../../p4/README.md)へ戻れます。

| 観点 | 結果・状態 | 証拠 |
|---|---|---|
| SDK0.3/1.0互換 |9/9。Card/旧alias、buffered、working→artifact→completedのstream、固定エラー、legacy取消し | `services/guide-agent/test/a2a-contract.test.mjs`、Node22 imageで成功 |
| runtime entrypoint | mode未指定はexit1。Insurance/Weatherの2役でhealthと固定A2A canary応答成功 | `tests/e2e/p4/runtime-smoke.mjs`、[runtime要約](canary-runtime.json) |
| Kubernetes直接通信 | RoleごとのCard/両版4要求に加え、最終fixtureの通常・逐次stream・取消し10件が成功。進行先着の時刻差も確認 | [初期4件](direct-probe-01.json)・[最終10件](cluster-direct-01.json) |
| 配備とimage | 既存namespace内Deployment/ClusterIP各2、Ready/UID10001、live config ID一致、宣言diff0 | [runtime要約](canary-runtime.json)。環境固有metadataはprivate管理側 |
| 宣言の境界 |7 tests。別namespace/親Gateway/UPDATE、auth/proxy/本文logging、重複/Model混入、mutable tag/別content IDを拒否 | `tests/e2e/p4/` |
| Konnect Agent2件 | 本人承認後12/5にCREATE2成功、失敗0。2件readback、再plan変更0 | [適用要約](agent-apply-receipt.json)、[元plan要約](agent-plan-receipt.json)。完全plan/実IDはprivate保存 |
| AI Gateway2.3.3越し | 両Cardと通常/逐次stream/取消し10件成功。working4〜9ms、artifact254〜260ms | [初回失敗](gateway-probe-20261205-01.json)・[成功10件](gateway-probe-20261205-02.json) |

imageはNode22.23.5、SDK1.3.0、Express5.3.0、arm64。protocol fixtureだけの例外として、content由来tagをMinikube cacheへloadしNever pullで使います。正式Guideのghcr digest配布を実施済みとはしません。registry digestとimage config IDの混同を避けています。

実LLM/Lakera/MCP/業務API呼出し0。Gateway越しのCard取得、JSON-RPC、逐次SSE、0.3取消しは登録後の実測です。初回はCardのnameが取得できず失敗し、後続runで同じ契約10件が成功しました。初回の応答本文が保存されていないため、失敗原因を設定伝播遅延とは断定しません。Cardの全field rewriteは網羅確認していません。SDK単体と直接通信の結果はGateway実測と別に数えます。UIの旧経路、Model/Provider/auth/guard・全hop exporterは未結合です。

このdirectoryのJSONは合否・role・固定公開artifact識別です。credential、管理CP ID、環境全dumpや実dataは含めません。
