# 実演の流れと質問例

> English: [DEMO.en.md](DEMO.en.md)

既存の直接MCPデモを説明する台本です。対象者はContext Mesh/Code Modeの価値を知りたい人です。構築は[運用](testing/OPERATIONS.md)、成否の判定は[検証](testing/README.md)、拡張の状態は[STATUS](testing/STATUS.md)を参照します。

## 実演前に確認する

利用可能なモデル認証、既存2MCP、API health、UI入口を確認します。過去の会話によるTool結果の再利用を避けるため、新しい会話で始めます。固定の合成fixtureを使い、実個人情報を入力しません。

## 1: 全体像を説明する

[構成説明](ARCHITECTURE.md)の俯瞰図で、Konnectは定義と生成、ローカル環境は実行を担うと説明します。今日動かす既存経路はUI→MCP→APIです。A2A・3段guard・全観測は拡張の採用設計として分けて説明します。

## 2: Weatherを集計する

質問: **過去10年の3月の平均気温Top5を教えてください。**

画面で `list_tools` / `get_schema` / `execute` を確認し、最後に都市名と平均だけが返ることを見ます。100都市×10年の3月レコードをAPIから取り、sandbox内で平均・ソート・Top5を計算します。年の基準はfixtureの2016〜2025年です。期待表は[Weather検証](testing/scenarios/TEST_WORLD_WEATHER.md)に保存しています。

## 3: InsuranceでAPIを結合する

次の質問をそれぞれ新しい会話で試します。

- **商品ごとに申込件数と成立した契約件数を集計し、成立率の高い順に上位5商品を示してください。申込と契約は別のAPIから取得してください。**
- **ステータスが「支払済」の保険金請求だけを対象に、支払額を商品別に合計し、上位5商品を示してください。請求対象の契約から商品を特定してください。**
- **既存契約の保険料ではなく、新規の自動車保険PRD-002を1990-01-01生・補償額300万円で試算し、月額と年額を教えてください。**

申込・契約・商品、または請求・契約・商品を結ぶTool選択とページングを見ます。試算は保存済み契約の参照ではなく、データを変更しない試算Toolを選びます。期待値は[Insurance検証](testing/scenarios/TEST_INSURANCE.md)を使います。

既存UIの「参照と試算だけ」という制限はpromptによるものです。APIには書込Toolも公開されるため、強制的な権限制御を実装済みと説明しません。個別の顧客行は表示せず、集計値を使います。

## 4: 中で何が起きたか確認する

UIのTool実行、[既存Grafanaログ](testing/setup/observability/README.md)、API呼出しを同じ時間帯で照合します。画面のToolごとの入出力トークンは文字数に基づく概算です。実LLM usage、料金、全hop traceとは分けて説明します。

## 5: 拡張実演の受入状況

Task249のP4固定ケースは、2つのrunに分けて受入済みです。最初のrunでS2の4件と単独のWeather／Insurance UI会話がPASSし、続くrunで両roleと取消しのUI会話がPASSしました。先行6件は再送していません。P4のcleanupはすべてPASSし、専用Policyは一時的な無効化後に復元・readbackしました。Lakera試験は利用者指示で省略し、Lakera Project UIでの確認は未実施です。一般的なPII・全sink・実請求の保証には使えません。

OpusとGeminiの両roleの固定会話は成功しました。途中でGuide imageを修正したため、同じコード・env・imageを保つGemini→Opus→Geminiと利用者による台本の再実行は未完了です。これらが終わるまでは、一連の拡張を完成した実演として扱いません。現在の[残る受入](testing/STATUS.md#残る受入)を参照してください。

目標の説明では、Chat UIの対話処理が保険ならInsurance Guide、気象ならWeather GuideへA2A委譲すると名前付きで示します。両Guideを一つの『Agent B』として実演しません。利用者は同じ画面で質問・進行・結果・失敗を確認し、担当GuideのTaskからMCP/API/LLMの観測へ辿れることを受入にします。必要な画面/Agentの改変は許容します。
