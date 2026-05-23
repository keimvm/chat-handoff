const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const backgroundPath = path.resolve(__dirname, "../src/background.js");
const backgroundSource = fs.readFileSync(backgroundPath, "utf8");

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function createBackgroundHarness() {
  const listeners = [];
  const createdDocuments = [];
  const runtimeMessages = [];
  const contextQueries = [];

  const root = {
    chrome: {
      offscreen: {
        createDocument(options) {
          createdDocuments.push(options);
          return Promise.resolve();
        }
      },
      runtime: {
        getContexts(query) {
          contextQueries.push(query);
          return Promise.resolve([]);
        },
        getURL(filePath) {
          return `chrome-extension://extension-id/${filePath}`;
        },
        onMessage: {
          addListener(listener) {
            listeners.push(listener);
          }
        },
        sendMessage(message, callback) {
          runtimeMessages.push(message);
          callback({ ok: true });
        }
      }
    }
  };

  vm.createContext(root);
  vm.runInContext(backgroundSource, root, { filename: backgroundPath });

  return {
    contextQueries,
    createdDocuments,
    listeners,
    runtimeMessages
  };
}

test("copies Markdown through a background-managed offscreen document", async () => {
  const background = createBackgroundHarness();
  const responses = [];

  const keepsMessageChannelOpen = background.listeners[0](
    {
      type: "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN",
      markdown: "# Export\n\nCopied through offscreen"
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(keepsMessageChannelOpen, true);
  assert.deepEqual(responses.map((response) => response.ok), [true]);
  assert.deepEqual(plain(background.contextQueries), [
    {
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: ["chrome-extension://extension-id/offscreen/offscreen.html"]
    }
  ]);
  assert.deepEqual(plain(background.createdDocuments), [
    {
      url: "offscreen/offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Copy a Conversation Export when popup clipboard access is blocked."
    }
  ]);
  assert.deepEqual(plain(background.runtimeMessages), [
    {
      type: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD",
      markdown: "# Export\n\nCopied through offscreen"
    }
  ]);
});
