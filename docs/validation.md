# ローカル検証

初回は `pnpm install --frozen-lockfile` で開発用の依存関係を用意する。以降はブラウザでの検証前に次のコマンドを実行する。

```sh
pnpm validate
```

型検査、拡張機能と共通エンジンのビルド、Vitest、マニフェストと JavaScript 構文の検査をまとめて実行する。外部送信・永続保存 API の静的検査は TypeScript ソースと配布物を対象にする。

## 導入とブラウザ検証

`pnpm build` で作成する **`dist/` が拡張機能の読み込み先**。Chrome の拡張機能管理画面でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」で選択する。読み込み後もこのディレクトリを残す。更新時は拡張と対象タブを再読み込みする。

ブラウザでの自動検証には次のコマンドを使う。最初の行は初回のみ。既存の Chrome for Testing を使う場合は環境変数 `CHROME` に実行ファイルの絶対パスを指定できる。

```sh
pnpm exec playwright-core install chromium --no-shell
pnpm validate
pnpm test:popup
```

[ポップアップの検証](../scripts/verify-popup.mjs) は一時プロファイルに配布物を読み込み、拡張ボタンから起動する。対象ページへの通信は模擬 HTML に置き換え、クリップボードはポップアップと Service Worker の両方でテスト用に置き換える。保存は一時ディレクトリにダウンロードしたファイルを照合する。実際の会話、ログイン、OS のクリップボードは使わない。

- [ポップアップ](../src/extension/popup.ts) と [タブ側の処理](../src/content/connect.ts) を文書単位で接続する。取得の上限は暫定で 60 秒、進展なし 25 回。閉じると取得と転送を中止し、警告中や保存待ちの結果も破棄する。
- ポップアップでコピーを拒否された場合のみワーカーで一度試す。利用できない場合は同じ取得分を保存できる。Chrome と Edge での OS への書き込みは別途確認する。

### 実画面の検証記録（2026-12-13）

macOS の Google Chrome 159 でログイン済みの通常チャットを各 1 件確認した。検証中はポップアップで件数と警告を受け取った直後に取得結果を破棄するよう一時的に変更した。タブに注入した `content.js` は通常版とハッシュが一致した。会話のコピー、保存、メッセージ送信は行っていない。通常版を再読み込みした後、3 サービスで操作ボタンの表示まで確認した。

| サービス | 画面上の照合根拠 | 取得結果 |
| --- | --- | --- |
| ChatGPT | 質問と回答の見出しが各 2 件 | 4 件。先頭・末尾・総数・連続性が未確認のため警告 |
| Gemini | 質問と回答の操作ボタンが各 2 件 | 4 件。同じ理由で警告 |
| Claude | 画面が示す全 8 件のうち 1〜8 件目を照合 | 8 件、全件確認。開始位置を変えても一致 |

- Gemini では、読み上げ用の見出しと同じ質問の本文に `aria-hidden` が付いた場合、表示中の質問が 1 件抜けていた。該当する本文行に限って読み取るよう修正し、同じ会話で 3 件から 4 件になった。CSS で非表示の行と読み上げ用の見出しは除く。
- Claude では、発言のない別パネルを会話候補に含めていた。パネルの中に発言があるかを確認するよう修正し、同じ会話で対象不明から全 8 件取得になった。
- Chrome for Testing 160 では `pnpm test:live` で [3 サービスの未ログイン画面](../scripts/verify-live.mjs) を確認した。このコマンドは各サービスの実サイトに接続し、ポップアップがスクリプト注入前に停止することだけを検査する。
- 実画面でのプロジェクト内チャット、本文・添付の完全一致、実データのコピーと保存、Edge は未検証。今回の件数は各 1 件の結果で、他の会話の完全性を保証しない。

実画面で追加検証する場合は [利用条件と受け入れ条件](requirements.md) を確認し、許可された会話に限定する。通常版は全件確認時に選んだ操作を直ちに実行する。件数だけを確認したい場合、通常版のコピーや保存を押さない。

### サービス別の抽出

`pnpm test:popup` は [サービス別の模擬画面](../scripts/verify-providers.mjs) も実行する。各サービスで通常チャットとプロジェクト内の個別チャットを想定し、コピーの全文と保存したファイルを照合する。以下は [対応 URL](../src/providers/routes.ts) と抽出の手掛かり。管理画面、共有リンク、一覧は対象外。URL に加え、画面上でカスタム GPT や Gem を示す印が見つかった場合も中止する。

| サービス | 対象にする個別チャット | 発言・添付を読む範囲 |
| --- | --- | --- |
| [ChatGPT](../src/providers/chatgpt.ts) | `chatgpt.com` と `chat.openai.com` の `/c/<id>`、`/g/g-p-…/c/<id>` | 質問と回答が同じ枠に入る形式と、発言ごとの形式。会話選択領域の ID があれば URL と照合する。停止したターンなど、一つのターンに回答が複数ある場合はすべて読む。Canvas は会話内の表示情報だけを残す。 |
| [Gemini](../src/providers/gemini.ts) | `gemini.google.com` の `/app/<16桁の16進数>` と `/u/<番号>/app/…`。ノートブックからこの URL で開いたチャットを含む。 | `user-query` と `model-response` を区別し、表示中の回答と添付を読む。ノートブックの資料や別画面の Canvas は除く。 |
| [Claude](../src/providers/claude.ts) | `claude.ai/chat/<UUID>`。プロジェクト内でも同じ URL 形式を対象にする。 | 選択されたスレッドの発言だけを読む。プロジェクト資料や Artifacts の別画面は除く。仮想リストで再利用される `data-index` は発言 ID に使わない。 |

[会話の判定](../src/providers/page.ts) では、候補を一つに絞れない場合や、取得中・警告中に URL、対象領域、スレッド、分岐、同じ質問に対応する回答 ID の変更を検知した場合は出力しない。発言単位の `aria-posinset` と `aria-setsize` で先頭から末尾までの連続性を確認できない場合は、部分出力の確認を求める。遅延読み込みや仮想リストでは、同じ質問の再送、添付の対応、発言順と閲覧位置の復元も検証する。

模擬画面は第三者の [3 サービスの DOM 調査記録](https://github.com/JoonJ14/ai-conversation-navigator/blob/main/DOM-REFERENCE.md)、[会話 URL と本文範囲の記録](https://github.com/stevemayne/chat-export-extension#gemini-dom-assumptions)、[Gemini の個別チャット URL の記録](https://github.com/Curelove/gemini-web-chat-exporter/releases) などを参考にした。通し番号・総数や `data-branch-id`・`data-thread-id` などには検証用に付けた属性もある。専用 AI・生成中の識別や分岐変更などは模擬画面での検証に限る。

## 共通エンジンの検証

`pnpm build:engine` で [エンジンの入口](../src/engine.ts) を単独検証用の `.build/engine.js` にまとめる。配布物には含めない。

Chrome がある環境で `pnpm validate` の後に次を実行する。[模擬画面](../scripts/verify-engine.js) は空のタブに架空の会話を生成し、ビルドしたエンジンの判定、発言順、復元位置、分割転送と Markdown を照合する。ログインやクリップボードへの書き込みは行わない。

```sh
npx --yes --package @playwright/cli@0.1.26 playwright-cli --session handoff-engine open about:blank --browser chrome
npx --yes --package @playwright/cli@0.1.26 playwright-cli --session handoff-engine run-code --filename scripts/verify-engine.js
npx --yes --package @playwright/cli@0.1.26 playwright-cli --session handoff-engine close
```

### サービス別の処理と接続するとき

- [ConversationPage](../src/content/scan.ts) の `target()` は対象が不明な場合に `null` を返すか、理由を示す `CaptureError` を投げる。`observe()` は同じ会話の確定済みの発言だけを画面順に返す。通し番号は 1 始まり。画面内だけの行番号や件数を使わず、不明な項目は省略する。先頭・末尾の根拠がない場合はスクロール端に着いても警告になる。
- 本文範囲を [readContent](../src/content/structure.ts) に渡す。標準の画像・ダウンロードリンク以外の添付や成果物は `reference` で表示情報に変換し、別回答や操作部品は `exclude` で外す。出典 URL はサービス側で対象会話のリンクと確認してから保存時にだけ渡す。
- 文書内で [CaptureEngine](../src/content/capture.ts) の取得を直列に扱う。`capture` に切断用の `AbortSignal`、制限時間、進展のない試行の上限を渡す。検証用の上限値は実サービス用には未調整。再試行は同じインスタンスで `capture` を呼び直す。
- 全件なら `prepare(id)`、警告時は利用者の選択後だけ `prepare(id, "accept-partial")` を呼ぶ。`receiveBody` は分割受信後、出力直前に `verify(id)` で対象を再照合する。コピーに失敗して後から保存する場合にも `verify(id)` を行う。完了時は `clear(id)`、切断時は取得に使ったコントローラーの `abort()` で破棄する。
