const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const contentScriptPath = path.resolve(__dirname, "../src/content-script.js");
const contentScriptSource = fs.readFileSync(contentScriptPath, "utf8");

function loadContentScript(options = {}) {
  let listener = null;
  const root = {
    chrome: {
      runtime: {
        onMessage: {
          addListener(nextListener) {
            listener = nextListener;
          }
        }
      }
    },
    document: {},
    location: { href: "https://chatgpt.com/c/abc123" },
    ChatGptHandoffTargetConversation: {
      detectTargetConversation() {
        return { ok: true, status: "ready", sourceUrl: "https://chatgpt.com/c/abc123" };
      }
    },
    ChatGptHandoffTraceContext: require("../src/trace-context.js"),
    ChatGptHandoffMessageContract: require("../src/message-contract.js"),
    ChatGptHandoffVisibleConversationExporter: {
      createVisibleConversationExport(input) {
        if (options.onCreateVisibleConversationExport) {
          options.onCreateVisibleConversationExport(input);
        }

        if (options.createVisibleConversationExport) {
          return options.createVisibleConversationExport();
        }

        return {
          ok: true,
          filename: "chatgpt-conversation.md",
          markdown: options.markdown || "short export"
        };
      }
    }
  };

  vm.createContext(root);
  vm.runInContext(contentScriptSource, root, { filename: contentScriptPath });

  return {
    send(message) {
      let response;
      listener(message, {}, (nextResponse) => {
        response = nextResponse;
      });
      return response;
    },
    sendAsync(message) {
      return new Promise((resolve) => {
        listener(message, {}, resolve);
      });
    }
  };
}

test("transfers a visible Conversation Export through create, chunk read, and clear messages", async () => {
  const longMarkdown = "# Export\n\n" + "Long conversation line\n".repeat(5000);
  const contentScript = loadContentScript({ markdown: longMarkdown });

  const created = await contentScript.sendAsync({ type: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT" });

  assert.equal(created.ok, true);
  assert.equal(created.filename, "chatgpt-conversation.md");
  assert.equal(created.markdown, undefined);
  assert.equal(created.markdownLength, longMarkdown.length);
  assert.match(created.exportId, /^visible-export-/);

  let copiedMarkdown = "";
  let offset = 0;
  while (true) {
    const chunk = contentScript.send({
      type: "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      exportId: created.exportId,
      offset,
      chunkSize: 4096
    });

    assert.equal(chunk.ok, true);
    assert.equal(chunk.offset, offset);
    assert.ok(chunk.chunk.length <= 4096);
    copiedMarkdown += chunk.chunk;
    offset = chunk.nextOffset;

    if (chunk.done) {
      break;
    }
  }

  assert.equal(copiedMarkdown, longMarkdown);

  const cleared = contentScript.send({
    type: "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT",
    exportId: created.exportId
  });
  assert.equal(cleared.ok, true);

  const afterClear = contentScript.send({
    type: "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
    exportId: created.exportId,
    offset: 0,
    chunkSize: 4096
  });
  assert.equal(afterClear.ok, false);
  assert.equal(afterClear.traceContext.stage, "read-visible-export-chunk");
});

test("passes the requested Markdown format to the visible exporter", async () => {
  let requestedFormat = null;
  const contentScript = loadContentScript({
    onCreateVisibleConversationExport(input) {
      requestedFormat = input.format;
    }
  });

  const created = await contentScript.sendAsync({
    type: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
    format: "copy"
  });

  assert.equal(created.ok, true);
  assert.equal(requestedFormat, "copy");
});

test("stores a visible Conversation Export created asynchronously", async () => {
  const contentScript = loadContentScript({
    createVisibleConversationExport: async () => ({
      ok: true,
      filename: "chatgpt-conversation.md",
      markdown: "async export"
    })
  });

  const created = await contentScript.sendAsync({ type: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT" });

  assert.equal(created.ok, true);
  assert.equal(created.filename, "chatgpt-conversation.md");
  assert.equal(created.markdown, undefined);
  assert.equal(created.markdownLength, "async export".length);
  assert.match(created.exportId, /^visible-export-/);
});

test("returns a user-facing failure when export is blocked by an in-progress Assistant response", async () => {
  const contentScript = loadContentScript({
    createVisibleConversationExport: async () => ({
      ok: false,
      status: "blocked",
      reason: "Assistant response is still in progress",
      nextAction: "Wait for the Assistant response to finish, then export again.",
      stage: "create-visible-export"
    })
  });

  const created = await contentScript.sendAsync({ type: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT" });

  assert.equal(created.ok, false);
  assert.equal(created.reason, "Assistant response is still in progress");
  assert.equal(created.nextAction, "Wait for the Assistant response to finish, then export again.");
  assert.equal(created.traceContext.stage, "create-visible-export");
  assert.equal(created.exportId, undefined);
  assert.equal(created.markdownLength, undefined);
});
