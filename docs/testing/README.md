# 検証と証拠の確認

> English: [TESTING.en.md](README.en.md)

どの層で何を確認したかを分けます。Pod Running、API health、MCP handshake、Tool実行、実LLM、UI実演は別の確認です。基準日と保証範囲は[STATUS](STATUS.md)を参照します。

## 文書と結果を選ぶ

| 観点 | 手順・説明 | 結果・状態 |
|---|---|---|
| 既存UI→MCP→APIの正常系 | [INSTRUCTIONS](INSTRUCTIONS.md) | [STATUS](STATUS.md) |
| Weatherの集計とsandbox | [Weatherケース](scenarios/TEST_WORLD_WEATHER.md)・[単体検証](code-mode/CODE_MODE_LOCAL_TEST.md) | ケース内の期待表/画面/ログ |
| Insuranceの結合・試算 | [Insuranceケース](scenarios/TEST_INSURANCE.md) | [当時のevidence](evidence/insurance-2026-09-29/README.md) |
| 新E2Eの成立性・拒否・trace | [P1入口](p1/README.md) | [P1結果](p1/p1-results.md) |
| 本文保護・Loki/Tempo保存・実SDK trace | [P3手順](p3/README.md) | [P3結果](evidence/p3-2026-12-04/README.md) |
| GuideのA2A版・canary・登録preview | [P4手順](p4/README.md) | [P4結果](evidence/p4-2026-12-04/README.md) |
| 環境の構築・停止・再開 | [OPERATIONS](OPERATIONS.md)・[setup](setup/) | [最新実地確認](evidence/live-2026-12-03/README.md) |
| 実行結果の保存場所 | [evidence案内](evidence/README.md) | 公開要約と非公開receiptを区別 |
| 失敗と回復の調査 | [troubleshooting](troubleshooting-log.md) | 日付付き履歴 |

以下は検証の基本方針です。目的の観点を選び、対応する結果と対象版を確認してください。

## 既存デモの確認順

1. [INSTRUCTIONS](INSTRUCTIONS.md)でWeather API healthと2つのMCPを確認します。
2. [Weatherケース](scenarios/TEST_WORLD_WEATHER.md)と[Insuranceケース](scenarios/TEST_INSURANCE.md)の質問・期待表を使います。
3. UIのTool履歴、API結果、既存ログを同じ時間帯で照合します。
4. 既存ケースの成功を、新E2EのA2A/保護/traceの成功へ転用しません。

## LLMを呼ばず基準値を保存する

repoルートから、新しい出力先を指定します。このbranchの基準値scriptは既存出力を上書きしません。既定はローカルfixtureとfile hashの確認だけです。

```bash
python3 scripts/e2e_baseline.py --output docs/testing/evidence/local/baseline-offline-01.json
```

既存Minikube・localhost入口が準備済みなら、metadata/API health/MCP initialize・tool-listも取得できます。LLMや `tools/call` は呼びません。

```bash
python3 scripts/e2e_baseline.py --live --output docs/testing/evidence/local/baseline-live-01.json
```

成功時はliveの5確認がpass、Weatherは100都市/12,000件、両MCPは4 meta-toolを持ちます。取得したmetadataには自分の環境の識別が入るので、公開前に内容を確認します。clean cloneで全構築を再現した証明にはなりません。

## E2Eの限定実証を読む

[E2E入口](p1/README.md)と[P1結果](p1/p1-results.md)から、Proxy対直接の同値、方向別guard、MCP→HTTP APIの実parent、SDK admissionの検証へ進みます。stubによる分類器模擬と実SaaS、metadata sinkとTempoを別々に判定します。試験資源を変更するprobeは手順・対象・停止方法の確認後に実施します。

## 結果に残す情報

case ID、対象版/digest、入力fixture、期待値、実際、呼出し数、合否、未実施、停止/残存確認を残します。traceはtrace IDと実parent、費用はモデル・usage・帰属・重複を確認します。元PII/credentialを本文や証拠へ複写しません。

## 文書を変更した時

```bash
python3 scripts/check_docs.py --links --pairs
```

日英の読む順・見出し・command blockを揃えます。図はJSON IR/HTML/PNGを保存し、Markdown画像を対応するPages URLで包みます。実クリック・Viewer操作・配信hash一致を別途確認します。

## P2 Operator preview

- [P2 Operator更新のpreview・G2・切戻し](p2/README.md)
