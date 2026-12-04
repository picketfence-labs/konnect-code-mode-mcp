# P3 観測基盤の実地結果

> English: [README.en.md](README.en.md)

固定Alloy1.22.0/Tempo3.1.1、既存Loki2.6.1/Grafana10.3.3、注入Python image0.66b2-6を使った2026-12-04の限定試験です。[実行手順](../../p3/README.md)と[固定digest](../../../../config/observability/versions.json)を参照してください。

| 観点 | 結果 | 証拠 |
|---|---|---|
| 合成OTLPの保護・保存 | 13/13。本文3件と親子3span、native形式2spanを保存。未知属性除去、対象外/rawのdrop、メール/電話/認証文字列伏字、2048上限と切詰めmarkerを確認 | [probe-02.json](probe-02.json) |
| 実生成MCP→API→Tempo | 修正後2/2。FastMCP3.4.11、各runにMCP span41・HTTP client1・API server1を確認。APIの親はMCP HTTP client、保存済み全parentが接続 | [native-probe-02.json](native-probe-02.json) |
| 初回の非同期判定 | 初回の1run目は成功、2run目はAPI span取得前に判定して失敗。同じtraceの後着を確認して待機条件を修正 | [初回結果](native-probe-01.json) |
| label外への非注入 | 同じannotationを持つlabelなしPodのserver dry-runでSDK非注入。永続作成なし | [陰性対照](injection-negative-01.json) |
| 専用Alloyの停止/再開 | 0→1後に13/13を再確認。停止中・送信中のloss検査は対象外 | [再開後](probe-after-resume-01.json) |
| Grafana相互参照 | 実画面で保護本文→Open trace→3span、span→同じtraceのログへ戻る操作を確認 | 専用UID2件の宣言とprivate browser receipt。旧default保持・再preview変更0 |
| 元環境と撤去 | UI200、Weather health100/12000、旧2MCPのinitialize/listで4meta-tool。native canary5資源残存0。一時14318/18081/18080 forward停止 | 環境固有receiptはprivate管理側に保存 |

このdirectoryのJSONは生成した合成fixture・span識別子・合否です。PAT、接続秘密値、実環境dump、顧客recordは含めません。ConfigMap/Deployment/Service各2の本配置、SDK注入、実API呼出し、合成OTLPを区別して読んでください。

初回の待機不備を再発させない5 unit testsも成功しています。件数だけでは完了せず、必要なAPI parentとclient rootが揃ったことを検査します。Tempoの最初のconfig検証はflag値欠落で停止し、`-config.verify=true`へ修正後に成功しました。

元の生成MCP DeploymentとAPI Deploymentは変更していません。SDK試験は隔離複製、MCPのCP生成codeは無改変、APIはhealth GETのみ、LLM/Lakeraは0件です。

UI/A2A/LLM、Gateway exporter、常設API/MCPの全hop結合、停止中のloss、Tempoの時間経過retentionは未受入です。旧Logs volume欄のparse errorは再現し、本文とtraceは表示成功。共有基盤は更新していません。
