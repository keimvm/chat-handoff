const assert = require("node:assert/strict");
const test = require("node:test");

const { serializeConversationExport } = require("../src/conversation-export.js");

test("serializes a downloaded Conversation Export with source metadata and ordered turns", () => {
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
  }, { format: "download" });

  assert.equal(
    markdown,
    [
      "# ChatGPT Conversation Export",
      "",
      "- Source: https://chatgpt.com/c/abc123",
      "- Exported at: 2026-05-23T03:04:05.000Z",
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

test("serializes a Conversation Copy without source metadata or completeness notice", () => {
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
        markdown: "Please summarize this."
      },
      {
        role: "assistant",
        markdown: "Done."
      }
    ]
  }, { format: "copy" });

  assert.equal(
    markdown,
    [
      "## Conversation",
      "",
      "### User",
      "",
      "Please summarize this.",
      "",
      "### Assistant",
      "",
      "Done.",
      ""
    ].join("\n")
  );
  assert.doesNotMatch(markdown, /ChatGPT Conversation Export/);
  assert.doesNotMatch(markdown, /Source:/);
  assert.doesNotMatch(markdown, /Exported at:/);
  assert.doesNotMatch(markdown, /Completeness Notice/);
});

test("serializes Referenced Attachments as visible metadata without binary content", () => {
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
        markdown: "Please use these references.",
        attachments: [
          {
            kind: "image",
            name: "chart.png",
            altText: "Quarterly chart",
            url: "https://example.com/chart.png"
          },
          {
            kind: "file",
            name: "private-report.pdf",
            url: "data:application/pdf;base64,JVBERi0x"
          }
        ]
      }
    ]
  });

  assert.match(markdown, /Referenced Attachments:\n- Image: chart\.png\n  - Alt text: Quarterly chart\n  - URL: https:\/\/example\.com\/chart\.png\n- File: private-report\.pdf/);
  assert.doesNotMatch(markdown, /data:application\/pdf/);
  assert.doesNotMatch(markdown, /JVBERi0x/);
});
