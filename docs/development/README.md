# 開発資料

> English: [README.en.md](README.en.md)

利用者向けの説明は[docsの入口](../README.md)へ戻ります。ここでは変更の理由・判断境界・過去の調査を管理します。

- [Design Brief](design-brief.md): 合意した要求と開発履歴。
- [ADR](decisions/): 重要な構成・責任分担の判断。過去の版を最新推奨と混同しないため、日時を保持します。
- [Code Mode調査](history/CODE_MODE.md): 当時の技術調査。現在の確認状況は[testing/STATUS](../testing/STATUS.md)を参照します。
- [エージェント作業規則](AGENT_INSTRUCTIONS.md): repo固有の作業・承認・Git規則。
- [障害/検証履歴](../testing/troubleshooting-log.md): 成功だけでなく失敗と回復も保存します。

rootのCLAUDE.md/AGENTS.mdとchat-ui配下の同名ファイルは、ツールが自動発見する入口です。利用者向け説明文書とは分けて残します。

- [Kubernetes配置・image契約](kubernetes-target.md): 2 Gatewayと両Guideの配置、ghcr、writer、P2/P4の配備条件。
