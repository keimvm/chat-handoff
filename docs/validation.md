# ローカル検証

ブラウザでの Supported Browser 検証に進む前に、次の 1 コマンドを実行する。

```sh
pnpm validate
```

この検証は extension metadata の解析、JavaScript 構文チェック、fixture-based behavior tests、privacy guard をまとめて実行する。privacy guard は Conversation Export の外部送信 API と extension storage への永続化 API が runtime code に入っていないことを確認する。
