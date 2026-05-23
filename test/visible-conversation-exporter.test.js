const assert = require("node:assert/strict");
const test = require("node:test");

const { createVisibleConversationExport } = require("../src/visible-conversation-exporter.js");

test("creates a Markdown Conversation Export from the current page DOM", () => {
  const turn = {
    nodeType: 1,
    tagName: "ARTICLE",
    children: [
      {
        nodeType: 1,
        tagName: "P",
        children: [{ nodeType: 3, textContent: "Hello export" }],
        childNodes: [{ nodeType: 3, textContent: "Hello export" }],
        textContent: "Hello export",
        getAttribute: () => null,
        matches: () => false
      }
    ],
    childNodes: [],
    textContent: "Hello export",
    getAttribute(name) {
      if (name === "data-message-author-role") {
        return "user";
      }
      return null;
    },
    matches: () => false,
    querySelector: () => null
  };
  turn.childNodes = turn.children;

  const result = createVisibleConversationExport({
    document: {
      querySelectorAll(selector) {
        assert.equal(selector, "main [data-testid^='conversation-turn-']");
        return [turn];
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.equal(result.ok, true);
  assert.equal(result.filename, "chatgpt-conversation-2026-05-23T03-04-05-000Z.md");
  assert.match(result.markdown, /# ChatGPT Conversation Export/);
  assert.match(result.markdown, /- Source: https:\/\/chatgpt.com\/c\/abc123/);
  assert.match(result.markdown, /### User\n\nHello export/);
});
