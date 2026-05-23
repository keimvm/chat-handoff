const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const offscreenPath = path.resolve(__dirname, "../offscreen/offscreen.js");
const offscreenSource = fs.readFileSync(offscreenPath, "utf8");

function createOffscreenHarness(options = {}) {
  const listeners = [];
  let clipboardText = null;

  const root = {
    ChatGptHandoffMessageContract: require("../src/message-contract.js"),
    chrome: {
      runtime: {
        onMessage: {
          addListener(listener) {
            listeners.push(listener);
          }
        }
      }
    },
    navigator: {
      clipboard: {
        writeText(text) {
          clipboardText = text;
          if (options.clipboardError) {
            return Promise.reject(options.clipboardError);
          }

          return Promise.resolve();
        }
      }
    }
  };

  vm.createContext(root);
  vm.runInContext(offscreenSource, root, { filename: offscreenPath });

  return {
    listeners,
    get clipboardText() {
      return clipboardText;
    }
  };
}

test("writes Markdown to the offscreen clipboard listener", async () => {
  const offscreen = createOffscreenHarness();
  const responses = [];

  const keepsMessageChannelOpen = offscreen.listeners[0](
    {
      type: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD",
      markdown: "# Export\n\nOffscreen write"
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(keepsMessageChannelOpen, true);
  assert.equal(offscreen.clipboardText, "# Export\n\nOffscreen write");
  assert.deepEqual(responses.map((response) => response.ok), [true]);
});

test("reports failure without returning Markdown content from the offscreen listener", async () => {
  const offscreen = createOffscreenHarness({
    clipboardError: new Error("Cannot copy alice@example.com token-123")
  });
  const responses = [];

  offscreen.listeners[0](
    {
      type: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD",
      markdown: "# Export\n\nalice@example.com token-123"
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(responses.map((response) => response.ok), [false]);
});
