const assert = require("node:assert/strict");
const test = require("node:test");

const { createVisibleConversationExport } = require("../src/visible-conversation-exporter.js");

function text(value) {
  return {
    nodeType: 3,
    textContent: value
  };
}

function turnElement(role, markdown) {
  const paragraph = {
    nodeType: 1,
    tagName: "P",
    children: [text(markdown)],
    childNodes: [text(markdown)],
    textContent: markdown,
    getAttribute: () => null,
    matches: () => false
  };
  const turn = {
    nodeType: 1,
    tagName: "ARTICLE",
    children: [paragraph],
    childNodes: [paragraph],
    textContent: markdown,
    getAttribute(name) {
      if (name === "data-message-author-role") {
        return role;
      }
      return null;
    },
    matches: () => false,
    querySelector: () => null
  };
  return turn;
}

test("creates a Markdown Conversation Export from the current page DOM", async () => {
  const result = await createVisibleConversationExport({
    document: {
      querySelectorAll(selector) {
        assert.equal(selector, "main [data-testid^='conversation-turn-']");
        return [turnElement("user", "Hello export")];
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

test("blocks export while an Assistant response is still in progress", async () => {
  const result = await createVisibleConversationExport({
    document: {
      querySelector(selector) {
        return selector.includes("stop-button") ? { nodeType: 1 } : null;
      },
      querySelectorAll() {
        return [turnElement("assistant", "Partial answer")];
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z"
  });

  assert.deepEqual(result, {
    ok: false,
    status: "blocked",
    reason: "Assistant response is still in progress",
    nextAction: "Wait for the Assistant response to finish, then export again.",
    stage: "create-visible-export"
  });
});

test("loads older Conversation Turns before exporting when the top can be confirmed", async () => {
  const scrollCalls = [];
  const scrollRoot = {
    scrollTop: 320,
    scrollHeight: 1200,
    clientHeight: 600,
    scrollTo(options) {
      const top = typeof options === "object" ? options.top : arguments[1];
      scrollCalls.push(top);
      this.scrollTop = top;
      visibleTurns = [
        turnElement("user", "Older prompt"),
        turnElement("assistant", "Current answer")
      ];
    }
  };
  let visibleTurns = [turnElement("assistant", "Current answer")];

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: scrollRoot,
      querySelectorAll(selector) {
        assert.equal(selector, "main [data-testid^='conversation-turn-']");
        return visibleTurns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(scrollCalls, [0, 320]);
  assert.equal(scrollRoot.scrollTop, 320);
  assert.match(result.markdown, /All available Conversation Turns were loaded before export\./);
  assert.match(result.markdown, /### User\n\nOlder prompt[\s\S]+### Assistant\n\nCurrent answer/);
});

test("stops older Conversation Turn loading after bounded attempts when completeness cannot be confirmed", async () => {
  const scrollCalls = [];
  const scrollRoot = {
    scrollTop: 320,
    scrollHeight: 2400,
    clientHeight: 600,
    scrollTo(options) {
      const top = typeof options === "object" ? options.top : arguments[1];
      scrollCalls.push(top);
      this.scrollTop = top === 0 ? 120 : top;
    }
  };

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: scrollRoot,
      querySelectorAll() {
        return [turnElement("assistant", "Current answer")];
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {},
    maxScrollAttempts: 3
  });

  assert.equal(result.ok, true);
  assert.deepEqual(scrollCalls, [0, 0, 0, 320]);
  assert.equal(scrollRoot.scrollTop, 320);
  assert.match(result.markdown, /Some older Conversation Turns may be missing because the page could not confirm full capture\./);
});

test("restores the starting scroll position when older Conversation Turn loading fails", async () => {
  const scrollCalls = [];
  const scrollRoot = {
    scrollTop: 320,
    scrollHeight: 1200,
    clientHeight: 600,
    scrollTo(options) {
      const top = typeof options === "object" ? options.top : arguments[1];
      scrollCalls.push(top);
      this.scrollTop = top;
    }
  };

  await assert.rejects(
    createVisibleConversationExport({
      document: {
        scrollingElement: scrollRoot,
        querySelectorAll() {
          return [turnElement("assistant", "Current answer")];
        }
      },
      sourceUrl: "https://chatgpt.com/c/abc123",
      exportedAt: "2026-05-23T03:04:05.000Z",
      waitForConversationLoad: async () => {
        throw new Error("load failed");
      }
    }),
    /load failed/
  );

  assert.deepEqual(scrollCalls, [0, 320]);
  assert.equal(scrollRoot.scrollTop, 320);
});
