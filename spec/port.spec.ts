import { expect, it } from "vitest";
import { captureReport, validCommand } from "../src/protocol/port";
import { chunkSize } from "../src/protocol/transfer";
import { conversationRoute } from "../src/providers/routes";

it.each([
  ["https://chatgpt.com/share/abcd1234-0000-4000-8000-000000000001", "ChatGPT", "abcd1234-0000-4000-8000-000000000001"],
  ["https://gemini.google.com/app/1234567890abcdef", "Gemini", "1234567890abcdef"],
  ["https://gemini.google.com/u/2/app/aabbccddeeff0011", "Gemini", "aabbccddeeff0011"],
  ["https://claude.ai/chat/abababab-1234-5678-bbbb-cccccccccccc", "Claude", "abababab-1234-5678-bbbb-cccccccccccc"]
])("会話の出典を確定する %s", (source, service, id) => {
  expect(conversationRoute(source + "?token=private#branch")).toEqual({ source, service, id });
});

it.each([
  "https://chatgpt.com/share/abcd1234-0000-4000-8000-000000000001/edit",
  "https://chat.openai.com/share/abcd1234-0000-4000-8000-000000000001",
  "https://gemini.google.com/app", "https://gemini.google.com/app/search", "https://gemini.google.com/notebook/123",
  "https://gemini.google.com/share/1234567890abcdef", "https://gemini.google.com/gem/1234567890abcdef",
  "https://gemini.google.com/u/user@example.com/app/1234567890abcdef",
  "http://gemini.google.com/app/1234567890abcdef", "https://gemini.google.com.evil.test/app/1234567890abcdef",
  "https://claude.ai/new", "https://claude.ai/chat", "https://claude.ai/chat/search",
  "https://claude.ai/project/abababab-1234-5678-bbbb-cccccccccccc",
  "https://claude.ai/share/abababab-1234-5678-bbbb-cccccccccccc",
  "https://claude.ai/code/abababab-1234-5678-bbbb-cccccccccccc",
  "https://x@claude.ai/chat/abababab-1234-5678-bbbb-cccccccccccc"
])("対象外のページは注入前に拒否する %s", url => {
  expect(conversationRoute(url)).toBeNull();
});

it("ポップアップと注入先で同じ会話 URL を照合し、出典に検索条件を残さない", () => {
  for (const url of ["https://chatgpt.com/c/a", "https://chat.openai.com/c/b", "https://chatgpt.com/g/g-p-one/c/a"]) {
    expect(conversationRoute(url + "?token=secret#id")).toMatchObject({ service: "ChatGPT", source: url });
  }
  for (const url of ["http://chatgpt.com/c/a", "https://chatgpt.com.evil.test/c/a", "https://chatgpt.com:8443/c/a",
    "https://user@chatgpt.com/c/a", "https://chatgpt.com/share/a", "https://chatgpt.com/g/g-custom/c/a",
    "https://chatgpt.com/g/g-p-one/", "https://chatgpt.com/", undefined]) {
    expect(conversationRoute(url)).toBeNull();
  }
});

it("部分出力の承認と転送位置に暗黙の型変換を使わない", () => {
  expect(validCommand({ type: "capture", includeAttachments: true })).toBe(true);
  expect(validCommand({ type: "capture", includeAttachments: false })).toBe(true);
  expect(validCommand({ type: "capture", includeAttachments: "false" })).toBe(false);
  expect(validCommand({ type: "capture" })).toBe(false);
  expect(validCommand({ type: "prepare", id: 2, partial: false })).toBe(true);
  expect(validCommand({ type: "append", id: 1, offset: 0, chunk: "本文" })).toBe(true);
  for (const command of [null, {}, { type: "other", id: 1 }, { type: "prepare", id: 2, partial: "false" },
    { type: "prepare", id: 2 }, { type: "read", id: 2, offset: -1 }, { type: "begin", id: 3, length: 0 },
    { type: "append", id: 1, offset: 0, chunk: "a".repeat(chunkSize + 1) }, { type: "write", id: 1.5 }]) {
    expect(validCommand(command)).toBe(false);
  }
});

it("件数と判定が正しければ結果情報だけを渡し、不正な応答では自動出力に進まない", () => {
  const report = { state: "complete", id: 2, restored: true, count: 3, reasons: [], title: "会話名" };
  expect(captureReport({ ...report, body: "private" })).toEqual(report);
  for (const fields of [{ count: 0 }, { count: Infinity }, { reasons: ["gap"] }, { state: "warning" },
    { state: "warning", reasons: ["private"] }, { state: "abort" }, { restored: "yes" }, { title: undefined }]) {
    expect(() => captureReport({ ...report, ...fields })).toThrow("invalid-transfer");
  }
});
