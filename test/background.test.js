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

function createBackgroundHarness(options = {}) {
  const listeners = [];
  const createdDocuments = [];
  const injectedScripts = [];
  const runtimeMessages = [];
  const contextQueries = [];

  const root = {
    ChatGptHandoffMessageContract: require("../src/message-contract.js"),
    chrome: {
      offscreen: {
        createDocument(options) {
          createdDocuments.push(options);
          return Promise.resolve();
        }
      },
      scripting: {
        executeScript(injection) {
          injectedScripts.push(injection);
          if (
            options.mainFrameInjectionError &&
            injection.files &&
            !injection.target.allFrames
          ) {
            return Promise.reject(options.mainFrameInjectionError);
          }

          if (
            options.allFramesInjectionError &&
            injection.files &&
            injection.target.allFrames
          ) {
            return Promise.reject(options.allFramesInjectionError);
          }

          if (options.fileInjectionError) {
            return Promise.reject(options.fileInjectionError);
          }

          if (options.injectionError) {
            return Promise.reject(options.injectionError);
          }

          return Promise.resolve([{ frameId: 0 }]);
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
    injectedScripts,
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

test("injects target checker content scripts from the background worker", async () => {
  const background = createBackgroundHarness();
  const responses = [];

  const keepsMessageChannelOpen = background.listeners[0](
    {
      type: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
      tabId: 42
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(keepsMessageChannelOpen, true);
  assert.deepEqual(plain(responses), [{ ok: true }]);
  assert.deepEqual(plain(background.injectedScripts), [
    { target: { tabId: 42 }, files: ["src/message-contract.js"] },
    { target: { tabId: 42 }, files: ["src/trace-context.js"] },
    { target: { tabId: 42 }, files: ["src/target-conversation.js"] },
    { target: { tabId: 42 }, files: ["src/conversation-export.js"] },
    { target: { tabId: 42 }, files: ["src/visible-conversation-extractor.js"] },
    { target: { tabId: 42 }, files: ["src/visible-conversation-exporter.js"] },
    { target: { tabId: 42 }, files: ["src/content-script.js"] }
  ]);
});

test("falls back to all frames when main frame script injection fails", async () => {
  const background = createBackgroundHarness({
    mainFrameInjectionError: new Error("No frame with id 0")
  });
  const responses = [];

  const keepsMessageChannelOpen = background.listeners[0](
    {
      type: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
      tabId: 42
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(keepsMessageChannelOpen, true);
  assert.deepEqual(plain(responses), [{ ok: true }]);
  assert.deepEqual(plain(background.injectedScripts), [
    { target: { tabId: 42 }, files: ["src/message-contract.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/message-contract.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/trace-context.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/target-conversation.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/conversation-export.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/visible-conversation-extractor.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/visible-conversation-exporter.js"] },
    { target: { tabId: 42, allFrames: true }, files: ["src/content-script.js"] }
  ]);
});

test("reports Atlas as unsupported when both injection paths fail", async () => {
  const background = createBackgroundHarness({
    mainFrameInjectionError: new Error("Unknown error."),
    allFramesInjectionError: new Error("Unknown error.")
  });
  const responses = [];

  const keepsMessageChannelOpen = background.listeners[0](
    {
      type: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
      tabId: 42
    },
    {},
    (response) => responses.push(response)
  );
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(keepsMessageChannelOpen, true);
  assert.equal(responses[0].ok, false);
  assert.equal(responses[0].reason, "ChatGPT Atlas is not supported");
  assert.equal(responses[0].stage, "atlas-content-script-unsupported");
  assert.match(responses[0].nextAction, /Use Chrome or Edge/);
  assert.match(responses[0].nextAction, /main frame:/);
  assert.match(responses[0].nextAction, /all frames:/);
});
