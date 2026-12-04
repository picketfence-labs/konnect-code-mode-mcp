# 実地検証 2026-12-03

> English: [README.en.md](README.en.md)

Minikubeへ専用canary 8資源を実展開し、3 Pod Ready、SDK注入、生成MCP→Product API→OTLPの実parentを2 runで確認しました。元とcanaryの生成コードhashは一致、試験8資源は終了後にowner照合して削除済みです。

[公開要約](summary.json)は環境ID・秘密・raw payloadを含みません。Provider/Lakera呼出しは0件。A2A/LLM/Tempoまでの完成を示すものではありません。

[検証の案内](../../README.md)へ戻る。

## 実登録・混在Sourceの往復

既存Context Mesh CPへremote Weather Sourceと専用混在interfaceを作成し、Operatorが3つ目の生成MCPを実配置しました。実MCPからProduct healthと、標準MCP Proxy経由のWeather 3月10件/平均11.09℃を実行し、一致を確認しました。実LLMは呼んでいません。

旧Conversion Listener2件はURL/Tool/ACLを保ったまま、本repoの管理namespaceへ移管し、宣言差分0を確認しました。Agent登録とGuide本体の起動は別の状態です。

repo保存の[再確認probe](../../p1/README.md#混在sourceの読取往復を再確認する)でも同じ結果を取得しました。混在Serverの登録は限定API bootstrapによるもので、通常の本人UI担当手順とは区別します。管理namespace移管は旧Conversion URLの撤去や収容先変更を意味しません。
