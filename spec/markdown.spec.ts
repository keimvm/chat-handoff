import { expect, it } from "vitest";
import { conversationCopy, conversationExport } from "../src/core/markdown";
import { TurnCollector } from "../src/core/collector";

it("添付だけの発言も残す。ラベルと説明以外の属性を保持しない", () => {
  const collector = new TurnCollector();
  const image = { kind: "image" as const, name: "graph", altText: "推移", url: "https://example.org/private" };
  collector.observe({ turns: [{
    role: "assistant", id: "private-id", markdown: "",
    attachments: [image, { kind: "file", name: "資料.pdf" }, { kind: "artifact", name: "Canvas", caption: "草案" }]
  }] });
  const { turns } = collector.finish();
  expect(JSON.stringify(turns)).not.toContain("private");
  expect(conversationCopy(turns)).toBe([
    "## Conversation", "", "### Assistant", "", "Referenced Attachments:",
    "- Image: graph", "  - Alt text: 推移", "- File: 資料.pdf", "- Artifact: Canvas", "  - Caption: 草案", ""
  ].join("\n"));
});

it.each(["ChatGPT", "Gemini", "Claude"] as const)("%s の保存時だけ出典と日時を付ける", service => {
  const body = conversationCopy([{ role: "user", markdown: "質問" }, { role: "assistant", markdown: "回答" }]);
  expect(body).toBe("## Conversation\n\n### User\n\n質問\n\n### Assistant\n\n回答\n");
  const now = new Date("2026-12-13T00:00:00Z");
  const exported = conversationExport(body, service, "https://user:secret@example.org/c/one?q=signed#fragment", now);
  expect(exported).toBe(`# ${service} Conversation Export\n\n- Source: https://example.org/c/one\n- Exported at: ${now.toISOString()}\n\n${body}`);
  expect(() => conversationExport(body, service, "data:text/plain,private", now)).toThrow("invalid-source");
});
