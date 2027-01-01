import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { evaluateExport, evaluateZip } from "../scripts/eval-export.mjs";
import { historyFixture } from "../scripts/verify-chatgpt-history.mjs";

const source = "https://chatgpt.com/c/example";
const expected = {
  source, status: "全 3 件に出典 URL と日時を加えました。",
  turns: [
    { role: "User", windows: ["同じ質問"], shared: ["同じ質問"] },
    { role: "User", windows: ["同じ質問"], shared: ["同じ質問"], attachments: ["- File: 資料.pdf"] },
    {
      role: "Assistant", windows: ["最初の段落\n調査結果 地点", "調査結果 地点 値 東 12", "東 12 出典 末尾"],
      shared: ["最初の段落 調査結果", "段落 調査結果 地点 値 東 12 出典 末尾"],
      headings: ["調査結果"], tables: [[2, 2]], links: ["https://example.invalid/"]
    }
  ]
};

const exported = `# ChatGPT Conversation Export

- Source: ${source}
- Exported at: 2026-12-29T00:00:00.000Z

## Conversation

### User

同じ質問

### User

同じ質問

Referenced Attachments:
- File: 資料.pdf

### Assistant

最初の段落

調査結果

| 地点 | 値 |
| --- | --- |
| 東 | 12 |

[出典](https://example.invalid/)末尾
`;

it("元画面と公開版で表示の切れ目が違っても、同じ質問とその添付を発言ごとに照合する", () => {
  const result = evaluateExport(exported, expected);
  expect(result).toMatchObject({ pass: true, shared: true, failures: [] });
  expect(result.metrics.map(m => m.references)).toEqual([0, 1, 0]);
});

it.each([
  ["https://chat.openai.com/c/example", true],
  ["https://chat.openai.com/g/g-p-example/c/example", true],
  ["https://chat.openai.com/share/12345678-1234-1234-1234-123456789abc", false],
  ["https://chat.openai.com/c/example?token=private-marker", false],
  ["https://chat.openai.com.invalid/c/example", false]
])("出典が参照と一致していても対応する会話 URL だけを認める %s", (url, pass) => {
  const result = evaluateExport(exported.replace(source, url), { ...expected, source: url });
  expect(result).toMatchObject({ pass, failures: pass ? [] : ["header"] });
});

it("本文が完全一致しても、見出しが表に連結していれば構造の不合格を返す", () => {
  const merged = exported.replace("調査結果\n\n|", "調査結果|");
  expect(evaluateExport(merged, expected).failures).toEqual(["3:table-boundary", "3:heading"]);
});

it("名前のない画像参照の混入を本文の欠落と区別する", () => {
  const extra = exported + "\nReferenced Attachments:\n" + "- Image: image\n".repeat(4);
  const result = evaluateExport(extra, expected);
  expect(result.failures).toEqual(["3:attachments"]);
  expect(result.metrics[2].references).toBe(4);
});

it("同名の図を発言ごとに数え、ZIP 内の相対リンクも順に照合する", () => {
  const reference = structuredClone(expected);
  const attachments = [1, 2, 3, 4].flatMap(n => ["- Image: image", `  - ![Image ${n}](images/00${n}.png)`]);
  reference.turns[2].attachments = attachments;
  const markdown = exported + "\nReferenced Attachments:\n" + attachments.join("\n") + "\n";
  const result = evaluateExport(markdown, reference);
  expect(result.pass).toBe(true);
  expect(result.metrics[2].references).toBe(4);
  expect(evaluateExport(markdown.replace("004.png", "003.png"), reference).failures).toEqual(["3:attachments"]);
});

it("Markdown が一致しても ZIP 内の画像の不足、形式違い、余分なファイルを検出する", () => {
  const reference = structuredClone(expected);
  const attachments = ["- Image: image", "  - ![Image 1](images/001.png)"];
  reference.turns[2].attachments = attachments;
  const markdown = exported + "\nReferenced Attachments:\n" + attachments.join("\n") + "\n";
  const png = readFileSync("icons/icon-16.png");
  const evaluate = files => evaluateZip(zipSync({ "conversation.md": strToU8(markdown), ...files }, { level: 0 }), reference);
  expect(evaluate({ "images/001.png": png }).pass).toBe(true);
  for (const files of [{}, { "images/001.png": strToU8("private-marker") }, { "images/002.png": png },
    { "images/001.png": png, "images/002.png": png }]) {
    expect(evaluate(files)).toMatchObject({ pass: false, failures: ["images"] });
  }
});

it("画像がない ZIP でも生成ファイルの参照先と過不足を照合する", () => {
  const reference = structuredClone(expected);
  const name = "files/変更 #1.patch";
  const attachments = ["- File: [変更 #1.patch](files/%E5%A4%89%E6%9B%B4%20%231.patch)"];
  reference.turns[2].attachments = attachments;
  const markdown = exported + "\nReferenced Attachments:\n" + attachments.join("\n") + "\n";
  const evaluate = files => evaluateZip(zipSync({ "conversation.md": strToU8(markdown), ...files }, { level: 0 }), reference);
  const file = strToU8("内容");
  expect(evaluate({ [name]: file }).pass).toBe(true);
  for (const files of [{}, { "files/other": file }, { [name]: file, extra: file }]) {
    expect(evaluate(files)).toMatchObject({ pass: false, failures: ["files"] });
  }
});

it("同名ファイルの連番と日本語の ZIP 内パスを原本に対応させ、空ファイルも検査する", () => {
  const reference = structuredClone(expected);
  const attachments = ["- File: [試料.bin](files/%E8%A9%A6%E6%96%99.bin)",
    "- File: [試料.bin](files/%E8%A9%A6%E6%96%99-2.bin)"];
  reference.turns[2].attachments = attachments;
  const markdown = exported + "\nReferenced Attachments:\n" + attachments.join("\n") + "\n";
  const a = "files/試料.bin", b = "files/試料-2.bin";
  const bytes = new Uint8Array([0, 255, 128]);
  const empty = new Uint8Array();
  const original = { [a]: hash("sha256", bytes), [b]: hash("sha256", empty) };
  const evaluate = (first, second, attachmentSha256) => evaluateZip(zipSync({
    "conversation.md": strToU8(markdown), [a]: first, [b]: second
  }, { level: 0 }), { ...reference, attachmentSha256 });
  expect(evaluate(bytes, empty)).toMatchObject({ pass: true, attachmentBytes: "unchecked" });
  expect(evaluate(bytes, empty, original)).toMatchObject({ pass: true, attachmentBytes: "matched" });
  expect(evaluate(empty, bytes, original)).toMatchObject({
    pass: false, attachmentBytes: "mismatch", failures: ["attachment-bytes"]
  });
  for (const invalid of [null, [], {}, { [a]: original[a] }, { ...original, other: original[a] },
    { [a]: original[a], other: original[b] }, { ...original, [a]: "private-marker" }]) {
    expect(() => evaluate(bytes, empty, invalid)).toThrow(/SHA-256/);
  }
});

it("空白を無視した照合だけでコードブロックを合格にしない", () => {
  const code = "```js\n  sample()\n```";
  const reference = {
    source, status: "全 1 件に出典 URL と日時を加えました。",
    turns: [{ role: "Assistant", windows: [code] }]
  };
  const markdown = exported.split("### User")[0] + "### Assistant\n\n" + code;
  expect(evaluateExport(markdown, reference).failures).toEqual(["1:unsupported-code"]);
});

it.each([
  [source, source + "-other", "header"],
  ["00:00:00.000Z", "不明", "header"],
  ["### User\n\n同じ質問\n\n", "", "count"],
  ["### Assistant", "### User", "3:role"],
  ["資料.pdf", "別.pdf", "2:attachments"],
  ["最初の段落", "", "3:text"],
  ["調査結果\n\n", "調査結果\n\n調査結果\n\n", "3:text"],
  ["東 | 12", "12 | 東", "3:text"],
  ["末尾", "", "3:text"],
  ["| --- | --- |", "| --- |", "3:table-boundary"],
  ["https://example.invalid/", "https://example.invalid/other", "3:links"]
])("出力の差異を検出する %s → %s", (before, after, failure) => {
  expect(evaluateExport(exported.replace(before, after), expected).failures).toContain(failure);
});

it.each([
  { status: "取得できた 3 件のみ" },
  { status: "全 2 件に出典 URL と日時を加えました。" }
])("完了表示と実件数の両方を検査する $status", change => {
  expect(evaluateExport(exported, { ...expected, ...change }).failures).toEqual(["status"]);
});

it.each([
  { windows: ["最初の段落", "調査結果"] },
  { windows: ["最初。", "。末尾"] },
  { windows: ["最初反復反復", "反復反復末尾"] },
  { shared: ["公開時と異なる回答"] },
  { shared: undefined }
])("範囲の断絶、曖昧な接続、公開版の差分を成功にしない %#", change => {
  const reference = structuredClone(expected);
  Object.assign(reference.turns[2], change);
  expect(evaluateExport(exported, reference).failures).toContain(change.windows ? "3:coverage" : "3:share");
});

it("CLI は合格・不合格・入力エラーを区別し、本文や URL をログに出さない", () => {
  const dir = mkdtempSync(join(tmpdir(), "chat-eval-"));
  try {
    const json = join(dir, "reference.json");
    const md = join(dir, "export.md");
    for (const status of [0, 1, 2]) {
      writeFileSync(json, status === 2 ? "private-marker" : JSON.stringify(expected));
      writeFileSync(md, status === 1 ? exported.replace("末尾", "private-marker") : exported);
      const result = spawnSync(process.execPath, ["scripts/eval-export.mjs", json, md], { encoding: "utf8" });
      expect(result.status).toBe(status);
      expect(result.stdout + result.stderr).not.toMatch(/private-marker|同じ質問|最初の段落|資料\.pdf|https:/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const diagram = source => "```mermaid\n" + source + "\n```";
const first = "graph TD\n  A-->B\n\n  B-->C";
const second = "graph LR\n  C-->D";
const diagrams = {
  source, status: "全 1 件に出典 URL と日時を加えました。",
  turns: [{
    role: "Assistant", windows: ["開始 {{mermaid:1}} 中間 {{mermaid:2}} 終了"],
    shared: ["開始 {{mermaid:1}} 中間", "中間 {{mermaid:2}} 終了"], mermaid: [first, second]
  }]
};
const withDiagrams = exported.split("### User")[0] +
  ["### Assistant", "開始", diagram(first), "中間", diagram(second), "終了"].join("\n\n") + "\n";

it("プレビューと原文の対応を発言内の位置、空行、字下げまで照合する", () => {
  const result = evaluateExport(withDiagrams, diagrams);
  expect(result).toMatchObject({ pass: true, metrics: [{ characters: 6, mermaid: 2 }] });
});

it.each([
  [diagram(first), "", "mermaid"],
  [diagram(second), diagram(first), "mermaid"],
  [diagram(second), diagram(second) + "\n\n" + diagram(second), "mermaid"],
  ["  A-->B", " A-->B", "mermaid"],
  ["A-->B\n\n", "A-->B\n", "mermaid"],
  ["開始\n\n```mermaid", "開始```mermaid", "mermaid"],
  ["\n```\n\n終了", "\n```終了", "mermaid"],
  [diagram(first) + "\n\n中間", "中間\n\n" + diagram(first), "text"]
])("図の欠落・重複・原文変更・フェンス破損・位置ずれを検出する %#", (before, after, failure) => {
  expect(evaluateExport(withDiagrams.replace(before, after), diagrams).failures).toContain("1:" + failure);
});

const history = historyFixture();
const full = exported.slice(0, exported.indexOf("## Conversation")).replace(source, history.reference.source) + history.body;

it("停止した5問目の直後に6問目が続き、最初の4回答に7種類の図がある長い会話を照合する", () => {
  const result = evaluateExport(full, history.reference);
  expect(result).toMatchObject({ pass: true, failures: [] });
  expect(history.body.length).toBeGreaterThan(16384);
  expect(history.reference.turns.map(t => t.role[0]).join("")).toBe("UAUAUAUAUUAUAUAUA");
  const codes = history.reference.turns.flatMap(t => t.mermaid ?? []);
  expect(new Set(codes).size).toBe(7);
  expect(codes.map(code => code.split("\n").length)).toEqual([8, 8, 8, 9, 19, 20, 11]);
});

it("末尾9件だけで完了した初回の件数と完了表示を不合格にする", () => {
  const tail = full.slice(0, full.indexOf("### User")) + full.slice(full.indexOf("### User\n\n質問 5"));
  const result = evaluateExport(tail, { ...history.reference, status: "全 9 件に出典 URL と日時を加えました。" });
  expect(result.failures).toEqual(expect.arrayContaining(["status", "count"]));
});

it("同じ17件でも、出典13個の画像添付化と添付名の抜けを発言単位で検出する", () => {
  const changed = full.replace("Referenced Attachments:\n- File: 観測記録.pdf\n\n", "")
    .replace(/\[(出典\d+)\]\(https:\/\/example\.invalid\/6\/(?:\d|1[0-2])\)/g, "$1")
    .replace("### User\n\n質問 7", "Referenced Attachments:\n" + "- Image: icon\n".repeat(13) + "\n### User\n\n質問 7");
  const result = evaluateExport(changed, history.reference);
  expect(result.metrics[10]).toMatchObject({ links: 4, references: 13 });
  expect(result.failures).toEqual(["3:attachments", "11:attachments", "11:links"]);
});
