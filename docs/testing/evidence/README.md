# 検証結果の保存構成

> English: [README.en.md](README.en.md)

[検証の観点と手順](../README.md)から、このフォルダの結果へ進みます。

| 保存先 | 内容と公開範囲 |
|---|---|
| [insurance-2026-09-29](insurance-2026-09-29/README.md) | 既存Insuranceケースの回答とログ。合成データを使った当時の証拠 |
| [live-2026-12-03](live-2026-12-03/README.md) | 現行環境の再照合と、実展開したSDK canaryの安全な要約 |
| `local/` | 自分の環境で取得した出力。Git対象外 |
| `e2e-p0-*`・`e2e-p1-*` | 旧手元の実環境receipt。Git対象外。公開要約とは分離 |

公開要約にはcase・対象版・期待/実際・成否・保証範囲を記載します。credential、元PII、具体的な管理ID、raw実環境payloadは入れません。非公開receiptが必要な結果は、公開要約だけで第三者の独立再検証が済むとは説明しません。
