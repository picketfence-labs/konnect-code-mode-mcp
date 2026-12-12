# Tool結果のJSON object互換

[English](tool-response-compatibility.en.md)

GuideとA2AモードのUIは、モデル送信前にtool結果を直前のassistant call IDと宣言済みfunction名へ結び付ける。結果のcontentがJSON objectなら元の文字列を保持する。配列・null・スカラーは検証済みJSONの元文字列を `{"result":...}` の値へ埋め込み、非JSONテキストは文字列として包む。MCPへの要求・結果は変更しない。

これはOpenAI互換relayからGeminiのfunction_response.responseへ渡す形状をobjectへ揃える処理である。モデルのopaque metadata、arguments、contentの値を保持し、未知ID・重複・未解決callは送信前に拒否する。変換は予算会計より先に行い、最終bytesから予約する。

有限の実機診断ではname補完だけの2要求目は400のままだった。object補完を1件実評価した次の単回診断では2要求とも200となり、3要求目は送信前の上限で停止した。これは形状互換修正を支持する証拠であり、業務golden、全sink、PII上流非露出や実請求を保証しない。fresh runtimeでの業務再試行は別に記録する。

検証は固定Node22のGuide47件、UI12件とproduction build・型検査、実SDKのlocalhost3シナリオ。実Gatewayの認証値・応答本文はこの文書やGitへ保存しない。
