import { expect, it } from "vitest";
import { unzipSync } from "fflate";
import { downloadName, downloadPayload, prepareDownload } from "../src/extension/delivery";
import { conversationCopy, filePaths } from "../src/core/markdown";

const date = new Date(2026, 0, 2, 3, 4, 5);
const time = "_2026-01-02_03-04-05";

it.each([
  ["ChatGPT", "旅行の計画", "旅行の計画"],
  ["ChatGPT", "旅行の計画 - ChatGPT", "旅行の計画"],
  ["Gemini", "\u200e旅行の計画 - Google Gemini", "旅行の計画"],
  ["Gemini", "旅行の計画 - Gemini", "旅行の計画"],
  ["Claude", "旅行の計画 - Claude", "旅行の計画"],
  ["Claude", "GPT-5 - Claude - Claude", "GPT-5 - Claude"],
  ["ChatGPT", "使い方 - Claude", "使い方 - Claude"],
  ["ChatGPT", "はじめてのChatGPT", "はじめてのChatGPT"]
] as const)("%s のタブ名「%s」から会話名だけを使う", (service, title, name) => {
  expect(downloadName(title, service, date)).toBe(name + time);
});

it.each([
  ["ChatGPT", ""], ["ChatGPT", "ChatGPT"], ["Gemini", "\u200eGoogle Gemini"], ["Gemini", "Gemini"],
  ["Claude", "Claude"], ["Claude", " ?/.. - Claude"]
] as const)("%s のタブ名「%s」に会話名がなければサービス名で補う", (service, title) => {
  expect(downloadName(title, service, date)).toBe(service.toLowerCase() + "-conversation" + time);
});

it("パスの区切りや制御文字を残さない", () => {
  expect(downloadName('../../A/B\\C: "何?" <x>|*\n\t\u202egnp.exe', "ChatGPT", date)).toBe("A B C 何 x gnp.exe" + time);
});

it("長い会話名でも日時と拡張子を残し、文字の途中で切らない", () => {
  expect(downloadName("𠮷".repeat(300), "ChatGPT", date)).toBe("𠮷".repeat(50) + time);
  expect(new TextEncoder().encode(downloadName("𠮷".repeat(300), "ChatGPT", date) + ".zip").length).toBeLessThan(255);
});

it("添付名からパス、制御文字、予約名を除き、展開先でのファイルの衝突を防ぐ", () => {
  const path = filePaths();
  expect(path("../../folder/..\\CON.txt")).toBe("files/_CON.txt");
  expect(path("a:b\u202e?.txt ")).toBe("files/a_b__.txt");
  expect(path("..")).toBe("files/file");
  expect(path("FILE")).toBe("files/FILE-2");
  expect(path("café.zip")).toBe("files/café.zip");
  expect(path("cafe\u0301.ZIP")).toBe("files/café-2.ZIP");
  expect(path("𠮷".repeat(300) + ".docx")).toBe("files/" + "𠮷".repeat(50) + ".docx");
});

it("表示名に Markdown の記号や同名の添付があっても相対リンクが別々の原本を指す", async () => {
  const files = ["案 [1](A) #1%.patch", "案 [1](A) #1%.patch", "../conversation.md"]
    .map(name => ({ kind: "file" as const, name }));
  const markdown = conversationCopy([{ role: "assistant", markdown: "回答", attachments: files }],
    new Map(files.map((file, index) => [file, index + 1])));
  const data = downloadPayload(JSON.stringify({
    markdown, images: [], files: files.map(({ name }, i) => ({ name, data: btoa(String(i)) }))
  }));
  const archive = prepareDownload(data, "ChatGPT", "https://chatgpt.com/c/test", "会話");
  const zip = unzipSync(new Uint8Array(await archive.blob.arrayBuffer()));
  const links = [...markdown.matchAll(/\]\((files\/[^)]+)\)/g)].map(match => decodeURIComponent(match[1]!));
  expect(links).toEqual(["files/案 [1](A) #1%.patch", "files/案 [1](A) #1%-2.patch", "files/conversation.md"]);
  expect(links.map(link => new TextDecoder().decode(zip[link]))).toEqual(["0", "1", "2"]);
  expect(new TextDecoder().decode(zip["conversation.md"])).toContain(markdown);
  expect(archive.name).toMatch(/\.zip$/);
});

it.each([null, {}, { name: "", data: "" }, { name: "X", data: 1 }, { name: "X", data: "!" }])(
  "不正な生成ファイルを受け取ったら保存しない %j", entry => {
    expect(() => downloadPayload(JSON.stringify({
      markdown: "## Conversation\n", images: [], files: [entry]
    }))).toThrow("invalid-transfer");
  }
);
