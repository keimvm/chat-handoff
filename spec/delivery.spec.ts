import { expect, it } from "vitest";
import { downloadName } from "../src/extension/delivery";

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
