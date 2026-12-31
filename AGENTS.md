# AGENTS.md

## 日本語出力ポリシー

自然言語の文書と GitHub Issue は日本語を基本とする。

## 取得・保存・拡張の検証

- 不具合は修正前に匿名の入力で再現し、修正後に同じ入力と正常例を試す。会話本文、実際の URL、添付名やファイルをテストやログに残さない。
- [検証スキル](.agents/skills/chat-handoff-verify/SKILL.md) で変更に合う試験を選ぶ。基本は `pnpm validate`、拡張の動作は `pnpm test:popup`、検証手順の回帰は `pnpm eval:agent`。
- 普段のブラウザが別の作業ツリーの `dist/` を使っていることがある。検証用コードをそこに置かない。`pnpm build` は導入用の `dist/` を作り直す。
- 模擬画面、実サービス、インストール版で確認した範囲を分ける。保存開始や件数だけで全量取得を断定しない。

## プロジェクトの運用

- Issue と PRD は [GitHub Issues](docs/agents/issue-tracker.md) で `gh` を使って管理する。分類には[既定の 5 ラベル](docs/agents/triage-labels.md)を使う。
- 要件と用語は[共通のドメイン文書](docs/agents/domain.md)を参照する。
