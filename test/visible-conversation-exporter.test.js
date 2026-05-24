const assert = require("node:assert/strict");
const test = require("node:test");

const exporterPath = require.resolve("../src/visible-conversation-exporter.js");
const targetConversation = require("../src/target-conversation.js");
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

function scrollRoot(options = {}) {
  return {
    nodeType: 1,
    tagName: options.tagName || "DIV",
    children: [],
    childNodes: [],
    parentElement: options.parentElement || null,
    textContent: "",
    scrollTop: options.scrollTop || 0,
    scrollHeight: options.scrollHeight || 0,
    clientHeight: options.clientHeight || 0,
    getAttribute: () => null,
    matches: () => false,
    querySelector: () => null,
    onScroll: options.onScroll || null,
    scrollTo(scrollOptions) {
      const top = typeof scrollOptions === "object" ? scrollOptions.top : arguments[1];
      this.scrollTop = top;
      if (typeof this.onScroll === "function") {
        this.onScroll(top);
      }
    }
  };
}

function loadExporterWithFirstConversationTurn(firstTurn) {
  const originalFindFirstConversationTurn = targetConversation.findFirstConversationTurn;
  delete require.cache[exporterPath];
  targetConversation.findFirstConversationTurn = () => firstTurn;
  const freshExporter = require("../src/visible-conversation-exporter.js");
  targetConversation.findFirstConversationTurn = originalFindFirstConversationTurn;
  delete require.cache[exporterPath];
  require("../src/visible-conversation-exporter.js");
  return freshExporter;
}

test("creates a Markdown Conversation Export from the current page DOM", async () => {
  const result = await createVisibleConversationExport({
    document: {
      querySelectorAll(selector) {
        assert.equal(selector, targetConversation.conversationTurnSelector);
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

test("creates a Conversation Copy when requested", async () => {
  const result = await createVisibleConversationExport({
    document: {
      querySelectorAll() {
        return [turnElement("user", "Hello copy")];
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    format: "copy"
  });

  assert.equal(result.ok, true);
  assert.equal(result.filename, "chatgpt-conversation-2026-05-23T03-04-05-000Z.md");
  assert.equal(result.markdown.startsWith("## Conversation\n\n### User\n\nHello copy"), true);
  assert.doesNotMatch(result.markdown, /Source:/);
  assert.doesNotMatch(result.markdown, /Completeness Notice/);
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
  let visibleTurns = [turnElement("assistant", "Current answer")];
  const documentScrollRoot = scrollRoot({
    scrollTop: 320,
    scrollHeight: 1200,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    scrollCalls.push(top);
    visibleTurns = [
      turnElement("user", "Older prompt"),
      turnElement("assistant", "Current answer")
    ];
  };

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: documentScrollRoot,
      querySelectorAll(selector) {
        assert.equal(selector, targetConversation.conversationTurnSelector);
        return visibleTurns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(scrollCalls, [0, 320]);
  assert.equal(documentScrollRoot.scrollTop, 320);
  assert.doesNotMatch(result.markdown, /All available Conversation Turns were loaded before export\./);
  assert.match(result.markdown, /### User\n\nOlder prompt[\s\S]+### Assistant\n\nCurrent answer/);
});

test("extracts Conversation Turns before restoring scroll position", async () => {
  const scrollCalls = [];
  let visibleTurns = [turnElement("assistant", "Current answer")];
  const documentScrollRoot = scrollRoot({
    scrollTop: 320,
    scrollHeight: 1200,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    scrollCalls.push(top);
    visibleTurns = top === 0
      ? [
        turnElement("user", "Older prompt"),
        turnElement("assistant", "Current answer")
      ]
      : [turnElement("assistant", "Current answer")];
  };

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: documentScrollRoot,
      querySelectorAll() {
        return visibleTurns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(scrollCalls, [0, 320]);
  assert.equal(documentScrollRoot.scrollTop, 320);
  assert.match(result.markdown, /### User\n\nOlder prompt[\s\S]+### Assistant\n\nCurrent answer/);
});

test("uses the Conversation Turn scroll ancestor instead of an already-at-top document scroller", async () => {
  const documentScrollCalls = [];
  const conversationScrollCalls = [];
  let visibleTurns = [turnElement("assistant", "Current answer")];
  const documentScrollRoot = scrollRoot({
    scrollTop: 0,
    scrollHeight: 600,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    documentScrollCalls.push(top);
  };
  const conversationScrollRoot = scrollRoot({
    scrollTop: 420,
    scrollHeight: 1800,
    clientHeight: 600
  });
  conversationScrollRoot.onScroll = (top) => {
    conversationScrollCalls.push(top);
    visibleTurns = top === 0
      ? [
        turnElement("user", "Older prompt"),
        turnElement("assistant", "Current answer")
      ]
      : [turnElement("assistant", "Current answer")];
  };
  visibleTurns[0].parentElement = conversationScrollRoot;

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: documentScrollRoot,
      querySelector(selector) {
        return selector === targetConversation.conversationTurnSelector ? visibleTurns[0] : null;
      },
      querySelectorAll() {
        for (const turn of visibleTurns) {
          turn.parentElement = conversationScrollRoot;
        }
        return visibleTurns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(documentScrollCalls, []);
  assert.deepEqual(conversationScrollCalls, [0, 420]);
  assert.match(result.markdown, /### User\n\nOlder prompt[\s\S]+### Assistant\n\nCurrent answer/);
});

test("finds the scroll root through the Target Conversation helper", async () => {
  const documentScrollCalls = [];
  const conversationScrollCalls = [];
  let visibleTurns = [turnElement("assistant", "Current answer")];
  const documentScrollRoot = scrollRoot({
    scrollTop: 0,
    scrollHeight: 600,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    documentScrollCalls.push(top);
  };
  const conversationScrollRoot = scrollRoot({
    scrollTop: 420,
    scrollHeight: 1800,
    clientHeight: 600
  });
  conversationScrollRoot.onScroll = (top) => {
    conversationScrollCalls.push(top);
    visibleTurns = top === 0
      ? [
        turnElement("user", "Older prompt"),
        turnElement("assistant", "Current answer")
      ]
      : [turnElement("assistant", "Current answer")];
  };
  visibleTurns[0].parentElement = conversationScrollRoot;
  const { createVisibleConversationExport: createExportWithTargetHelper } = loadExporterWithFirstConversationTurn(
    visibleTurns[0]
  );

  const result = await createExportWithTargetHelper({
    document: {
      scrollingElement: documentScrollRoot,
      querySelector() {
        return null;
      },
      querySelectorAll() {
        for (const turn of visibleTurns) {
          turn.parentElement = conversationScrollRoot;
        }
        return visibleTurns;
      }
    },
    sourceUrl: "https://chatgpt.com/c/abc123",
    exportedAt: "2026-05-23T03:04:05.000Z",
    waitForConversationLoad: async () => {}
  });

  assert.equal(result.ok, true);
  assert.deepEqual(documentScrollCalls, []);
  assert.deepEqual(conversationScrollCalls, [0, 420]);
});

test("stops older Conversation Turn loading after bounded attempts when completeness cannot be confirmed", async () => {
  const scrollCalls = [];
  const documentScrollRoot = scrollRoot({
    scrollTop: 320,
    scrollHeight: 2400,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    scrollCalls.push(top);
    documentScrollRoot.scrollTop = top === 0 ? 120 : top;
  };

  const result = await createVisibleConversationExport({
    document: {
      scrollingElement: documentScrollRoot,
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
  assert.equal(documentScrollRoot.scrollTop, 320);
  assert.doesNotMatch(result.markdown, /Some older Conversation Turns may be missing because the page could not confirm full capture\./);
});

test("restores the starting scroll position when older Conversation Turn loading fails", async () => {
  const scrollCalls = [];
  const documentScrollRoot = scrollRoot({
    scrollTop: 320,
    scrollHeight: 1200,
    clientHeight: 600
  });
  documentScrollRoot.onScroll = (top) => {
    scrollCalls.push(top);
  };

  await assert.rejects(
    createVisibleConversationExport({
      document: {
        scrollingElement: documentScrollRoot,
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
  assert.equal(documentScrollRoot.scrollTop, 320);
});
