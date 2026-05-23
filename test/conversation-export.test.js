const assert = require("node:assert/strict");
const test = require("node:test");

const { serializeConversationExport } = require("../src/conversation-export.js");

test("serializes a visible Conversation Export with source metadata and ordered turns", () => {
  const markdown = serializeConversationExport({
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    completeness: {
      status: "current-dom",
      notice: "Only currently available conversation turns were captured."
    },
    turns: [
      {
        role: "user",
        markdown: "Please summarize this.\n\n- Keep it short\n- Use Markdown"
      },
      {
        role: "assistant",
        markdown: "```js\nconsole.log(\"ok\");\n```"
      }
    ]
  });

  assert.equal(
    markdown,
    [
      "# ChatGPT Conversation Export",
      "",
      "- Source: https://chatgpt.com/c/abc123",
      "- Exported at: 2026-05-23T03:04:05.000Z",
      "",
      "## Completeness Notice",
      "",
      "Only currently available conversation turns were captured.",
      "",
      "## Conversation",
      "",
      "### User",
      "",
      "Please summarize this.",
      "",
      "- Keep it short",
      "- Use Markdown",
      "",
      "### Assistant",
      "",
      "```js",
      "console.log(\"ok\");",
      "```",
      ""
    ].join("\n")
  );
});
