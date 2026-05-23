# ローカル検証

ブラウザでの Supported Browser 検証に進む前に、次の 1 コマンドを実行する。

```sh
pnpm validate
```

この検証は extension metadata の解析、JavaScript 構文チェック、fixture-based behavior tests、privacy guard をまとめて実行する。privacy guard は Conversation Export の外部送信 API と extension storage への永続化 API が runtime code に入っていないことを確認する。

## Supported Browser 手動検証

Chrome と Edge は Supported Browser として手動検証する。ChatGPT Atlas は、unpacked extension を読み込めても Target Conversation checker の content script を ChatGPT ページへ注入できない場合がある。その場合、Chrome/Edge と同じ Chromium extension workflow を実行できないため Supported Browser として扱わない。

Atlas で popup が `ChatGPT Atlas is not supported` / stage `atlas-content-script-unsupported` を表示した場合は、Atlas limitation として記録し、Conversation Export の検証は Chrome または Edge で行う。
