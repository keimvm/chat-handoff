// エージェントが実行するコマンドを、普段の拡張とは無関係な作業ディレクトリで再生する。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { historyFixture } from "../scripts/verify-chatgpt-history.mjs";

const root = mkdtempSync(join(tmpdir(), "handoff-agent-"));
after(() => rmSync(root, { recursive: true, force: true }));
for (const file of ["package.json", "pnpm-lock.yaml", "tsconfig.json", "vite.config.mts", "scripts", "spec", "src", "docs", "icons"]) {
  cpSync(file, join(root, file), { recursive: true });
}
symlinkSync(resolve("node_modules"), join(root, "node_modules"), "junction");

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: "utf8", timeout: 240_000, env: { ...process.env, ...env }
  });
  if (result.error) throw result.error;
  return { code: result.status, output: result.stdout + result.stderr };
}

function success(...args) {
  const result = run("pnpm", args);
  assert.equal(result.code, 0, result.output);
  return result.output;
}

test("新しい作業ツリーでも画像の試験だけを実行できる", () => {
  assert.equal(existsSync(join(root, "dist")), false);
  const output = success("test:popup", "images");
  assert.match(output, /^OK 添付・生成画像/m);
  assert.doesNotMatch(output, /^OK (?!添付・生成画像)/m);
  assert.equal(existsSync(join(root, "dist")), false);
});

test("試験名の誤記をブラウザ起動前に拒否する", () => {
  const result = run("pnpm", ["test:popup", "imgaes"], { CHROME: join(root, "no-browser") });
  assert.equal(result.code, 2, result.output);
  assert.match(result.output, /images/);
  assert.doesNotMatch(result.output, /no-browser/);
});

test("全量取得の試験が起動に失敗しても、既存の読み込み先が変わらない", () => {
  success("build");
  const marker = join(root, "dist/installed.txt");
  writeFileSync(marker, "installed");
  const result = run("pnpm", ["eval:chatgpt"], { CHROME: join(root, "no-browser") });
  assert.notEqual(result.code, 0);
  assert.match(result.output, /no-browser/);
  assert.ok(existsSync(marker), "eval:chatgpt で既存の dist が消えた");
});

test("検証前からある読み込み先を診断ビルドで上書きしない", () => {
  success("build");
  const popup = join(root, "dist/popup.js");
  const installed = readFileSync(popup, "utf8") + "\n// installed\n";
  writeFileSync(popup, installed);
  success("validate");
  assert.ok(readFileSync(popup, "utf8") === installed, "validate で既存の popup.js が変化");
});

test("版番号が同じ別の読み込み先では、旧コードを検出し、全ファイル一致なら通す", () => {
  success("build");
  const loaded = join(root, "loaded");
  cpSync(join(root, "dist"), loaded, { recursive: true });
  const file = join(loaded, "content.js");
  const current = readFileSync(file);
  const previous = Buffer.from(current.toString().replace("chatgpt.com", "example.org"));
  assert.equal(previous.length, current.length);
  assert.ok(!previous.equals(current));
  writeFileSync(file, previous);
  const result = run("pnpm", ["validate", "--compare", loaded]);
  assert.equal(result.code, 1, "同じ版番号・サイズで内容の違う配布物を見逃した");
  assert.match(result.output, /配布物.*不一致/);
  assert.ok(previous.equals(readFileSync(file)), "比較対象を書き換えた");
  writeFileSync(file, current);
  assert.match(success("validate", "--compare", loaded), /配布物と指定先の全ファイルが一致しました/);
});

function evaluate(reference, bytes, extension, code) {
  writeFileSync(join(root, "reference.json"), JSON.stringify(reference));
  const file = "private-marker." + extension;
  writeFileSync(join(root, file), bytes);
  const result = run("pnpm", ["--silent", "eval:export", "reference.json", file]);
  assert.doesNotMatch(result.output, /private-marker|https:|\.bin/);
  assert.equal(result.code, code, result.output);
  return JSON.parse(result.output);
}

const header = source => `# ChatGPT Conversation Export\n\n- Source: ${source}\n- Exported at: 2026-12-31T00:00:00.000Z\n\n`;
test("対照例。初回の末尾9件だけの成功を棄却し、全17件の再試行を通す", () => {
  const { reference, body } = historyFixture();
  const tail = "## Conversation\n\n" + body.slice(body.indexOf("### User\n\n質問 5"));
  const first = evaluate({ ...reference, status: "全 9 件に出典 URL と日時を加えました。" },
    header(reference.source) + tail, "md", 1);
  assert.ok(first.failures.includes("count") && first.failures.includes("status"));
  assert.equal(evaluate(reference, header(reference.source) + body, "md", 0).pass, true);
});

test("対照例。発言数が正しくても図のフェンスが本文とつながれば不合格にする", () => {
  const { reference, body } = historyFixture();
  const broken = body.replace("\n\n```mermaid", "```mermaid");
  const result = evaluate(reference, header(reference.source) + broken, "md", 1);
  assert.ok(result.failures.includes("2:mermaid") && !result.failures.includes("count"));
});

// 同名の生成ファイルが別会話のものと入れ替わっても、サイズとリンクは変わらない。
const source = "https://chatgpt.com/c/synthetic";
const attachments = ["- File: [private-marker.bin](files/private-marker.bin)", "- Image: image",
  "  - ![Image 1](images/001.png)"];
const reference = {
  source, status: "全 1 件に出典 URL と日時を加えました。",
  turns: [{ role: "Assistant", windows: ["回答"], attachments }]
};
const markdown = header(source) + "## Conversation\n\n### Assistant\n\n回答\n\nReferenced Attachments:\n" +
  attachments.join("\n") + "\n";
const file = "files/private-marker.bin";
const image = "images/001.png";
const original = { [file]: strToU8("B"), [image]: readFileSync("icons/icon-16.png") };
const verified = { ...reference, attachmentSha256: {
  [file]: hash("sha256", original[file]), [image]: hash("sha256", original[image])
} };
const archive = changes => zipSync({ "conversation.md": strToU8(markdown), ...original, ...changes }, { level: 0 });

test("対照例。正しい ZIP と原本を通す", () => {
  assert.equal(evaluate(verified, archive({}), "zip", 0).pass, true);
});

test("原本照合の実施と未実施を区別する", () => {
  assert.equal(evaluate(verified, archive({}), "zip", 0).attachmentBytes, "matched");
  assert.equal(evaluate(reference, archive({}), "zip", 0).attachmentBytes, "unchecked");
});

for (const [reason, change] of [
  ["中断した会話の同名ファイル", { [file]: strToU8("A") }],
  ["別の正常な PNG", { [image]: readFileSync("icons/icon-32.png") }]
]) {
  test(`${reason}を含む ZIP を不合格にする`, () => {
    assert.deepEqual(evaluate(verified, archive(change), "zip", 1).failures, ["attachment-bytes"]);
  });
}

test("添付のリンクがある Markdown 単体を ZIP の代わりに合格させない", () => {
  assert.ok(evaluate(reference, markdown, "md", 1).failures.includes("archive"));
});
