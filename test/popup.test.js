const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const popupPath = path.resolve(__dirname, "../popup/popup.js");
const popupSource = fs.readFileSync(popupPath, "utf8");
const NativeURL = URL;

function PopupURL(value) {
  return new NativeURL(value);
}

PopupURL.createObjectURL = function createObjectURL() {
  return "blob:download";
};

PopupURL.revokeObjectURL = function revokeObjectURL() {};

function createElement(id) {
  const listeners = new Map();
  return {
    id,
    dataset: {},
    disabled: false,
    hidden: false,
    textContent: "",
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    click() {
      const listener = listeners.get("click");
      if (listener) {
        listener();
      }
    },
    append() {},
    remove() {}
  };
}

function createPopupHarness(options) {
  const elements = new Map(
    [
      "actionsPanel",
      "copyButton",
      "downloadButton",
      "statusDetail",
      "statusLabel",
      "traceId",
      "tracePanel",
      "traceStage"
    ].map((id) => [id, createElement(id)])
  );
  elements.get("actionsPanel").hidden = true;
  elements.set("statusPanel", createElement("statusPanel"));

  let domContentLoaded = null;
  const sentMessages = [];
  const runtimeMessages = [];
  const clearedExportIds = [];
  const downloads = [];
  const injectedScriptFiles = [];
  let clipboardText = null;
  let offscreenClipboardText = null;
  let remainingCheckTargetRuntimeErrors = options.checkTargetRuntimeErrorOnce ? 1 : Infinity;
  const markdown = options.markdown;

  const root = {
    Blob,
    URL: PopupURL,
    setTimeout(listener) {
      listener();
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
    },
    document: {
      addEventListener(type, listener) {
        if (type === "DOMContentLoaded") {
          domContentLoaded = listener;
        }
      },
      body: {
        append() {}
      },
      createElement(tagName) {
        const element = createElement(tagName || "element");
        if (tagName === "a") {
          element.click = () => {
            downloads.push({
              href: element.href,
              download: element.download
            });
          };
        }
        return element;
      },
      getElementById(id) {
        return elements.get(id) || null;
      },
      querySelector(selector) {
        if (selector === ".status-panel") {
          return elements.get("statusPanel");
        }
        return null;
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(message, callback) {
          runtimeMessages.push(message);
          if (message.type === "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS") {
            if (options.disableScriptingRecovery) {
              callback({
                ok: false,
                reason: "ChatGPT Atlas is not supported",
                nextAction: "Use Chrome or Edge for Conversation Export.",
                stage: "atlas-content-script-unsupported"
              });
              return;
            }

            if (options.scriptingRuntimeError) {
              callback({
                ok: false,
                reason: "ChatGPT Atlas is not supported",
                nextAction: "Use Chrome or Edge for Conversation Export.",
                stage: "atlas-content-script-unsupported"
              });
              return;
            }

            injectedScriptFiles.push(
              "src/message-contract.js",
              "src/trace-context.js",
              "src/target-conversation.js",
              "src/conversation-export.js",
              "src/visible-conversation-extractor.js",
              "src/visible-conversation-exporter.js",
              "src/content-script.js"
            );
            callback({ ok: true });
            return;
          }

          if (message.type === "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN") {
            offscreenClipboardText = message.markdown;
            if (options.offscreenClipboardError) {
              callback({ ok: false });
              return;
            }
            callback({ ok: true });
            return;
          }

          callback({ ok: false });
        }
      },
      tabs: {
        query(_query, callback) {
          callback([{ id: 42, url: options.tabUrl || "https://chatgpt.com/c/abc123" }]);
        },
        sendMessage(tabId, message, callback) {
          assert.equal(tabId, 42);
          sentMessages.push(message);

          if (message.type === "CHATGPT_HANDOFF_CHECK_TARGET") {
            if (
              options.checkTargetRuntimeError &&
              remainingCheckTargetRuntimeErrors > 0
            ) {
              remainingCheckTargetRuntimeErrors -= 1;
              root.chrome.runtime.lastError = options.checkTargetRuntimeError;
              callback();
              root.chrome.runtime.lastError = null;
              return;
            }

            callback({ ok: true, status: "ready" });
            return;
          }

          if (message.type === "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT") {
            callback({
              ok: true,
              exportId: "visible-export-1",
              filename: "chatgpt-conversation.md",
              markdownLength: markdown.length
            });
            return;
          }

          if (message.type === "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK") {
            if (options.readChunkFailure) {
              callback(root.ChatGptHandoffTraceContext.createFailureResult({
                reason: "Conversation Export is unavailable",
                nextAction: "Reload the ChatGPT page and try again.",
                stage: "read-visible-export-chunk"
              }));
              return;
            }

            const nextOffset = Math.min(message.offset + message.chunkSize, markdown.length);
            callback({
              ok: true,
              exportId: message.exportId,
              offset: message.offset,
              chunk: markdown.slice(message.offset, nextOffset),
              nextOffset,
              done: nextOffset >= markdown.length
            });
            return;
          }

          if (message.type === "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT") {
            clearedExportIds.push(message.exportId);
            callback({ ok: true });
          }
        }
      }
    },
    ChatGptHandoffTraceContext: require("../src/trace-context.js"),
    ChatGptHandoffMessageContract: require("../src/message-contract.js"),
    ChatGptHandoffTargetConversation: options.targetConversation || require("../src/target-conversation.js")
  };

  vm.createContext(root);
  vm.runInContext(popupSource, root, { filename: popupPath });
  domContentLoaded();

  return {
    elements,
    sentMessages,
    runtimeMessages,
    injectedScriptFiles,
    clearedExportIds,
    downloads,
    get clipboardText() {
      return clipboardText;
    },
    get offscreenClipboardText() {
      return offscreenClipboardText;
    }
  };
}

test("copies a Target Conversation through chunked transport and clears the export after success", async () => {
  const markdown = "# Export\n\n" + "Long copied line\n".repeat(5000);
  const popup = createPopupHarness({ markdown });

  popup.elements.get("copyButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(popup.clipboardText, markdown);
  assert.deepEqual(
    popup.sentMessages.map((message) => message.type),
    [
      "CHATGPT_HANDOFF_CHECK_TARGET",
      "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT"
    ]
  );
  assert.equal(popup.sentMessages[1].markdown, undefined);
  assert.equal(popup.sentMessages[1].format, "copy");
  assert.deepEqual(popup.clearedExportIds, ["visible-export-1"]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Markdown copied");
});

test("downloads a Conversation Export with download format through chunked transport", async () => {
  const markdown = "# ChatGPT Conversation Export\n\n## Conversation\n\n### User\n\nSave this";
  const popup = createPopupHarness({ markdown });

  popup.elements.get("downloadButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    popup.sentMessages.map((message) => message.type),
    [
      "CHATGPT_HANDOFF_CHECK_TARGET",
      "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
      "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
      "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT"
    ]
  );
  assert.equal(popup.sentMessages[1].format, "download");
  assert.deepEqual(popup.clearedExportIds, ["visible-export-1"]);
  assert.deepEqual(popup.downloads, [
    {
      href: "blob:download",
      download: "chatgpt-conversation.md"
    }
  ]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Download started");
});

test("injects content scripts and retries the target check when Atlas did not load the checker", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nRecovered target",
    checkTargetRuntimeError: { message: "Could not establish connection. Receiving end does not exist." },
    checkTargetRuntimeErrorOnce: true
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), [
    "CHATGPT_HANDOFF_CHECK_TARGET",
    "CHATGPT_HANDOFF_CHECK_TARGET"
  ]);
  assert.deepEqual(popup.injectedScriptFiles, [
    "src/message-contract.js",
    "src/trace-context.js",
    "src/target-conversation.js",
    "src/conversation-export.js",
    "src/visible-conversation-extractor.js",
    "src/visible-conversation-exporter.js",
    "src/content-script.js"
  ]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Target Conversation ready");
  assert.equal(popup.elements.get("actionsPanel").hidden, false);
});

test("checks Project Conversation pages instead of rejecting them in the popup preflight", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nProject conversation",
    tabUrl: "https://chatgpt.com/g/g-p-project123/c/abc123"
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), ["CHATGPT_HANDOFF_CHECK_TARGET"]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Target Conversation ready");
  assert.equal(popup.elements.get("actionsPanel").hidden, false);
});

test("uses the Target Conversation URL helper for popup preflight", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nHelper accepted target",
    tabUrl: "https://example.test/synthetic-target",
    targetConversation: {
      isSupportedTargetConversationUrl(url) {
        return url === "https://example.test/synthetic-target";
      }
    }
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), ["CHATGPT_HANDOFF_CHECK_TARGET"]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Target Conversation ready");
});

test("does not allow export actions after the target checker is unavailable", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nUnavailable target",
    checkTargetRuntimeError: { message: "Could not establish connection. Receiving end does not exist." },
    disableScriptingRecovery: true
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(popup.elements.get("statusLabel").textContent, "ChatGPT Atlas is not supported");
  assert.equal(popup.elements.get("actionsPanel").hidden, true);
  assert.equal(popup.elements.get("traceStage").textContent, "atlas-content-script-unsupported");

  popup.elements.get("copyButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(
    popup.sentMessages.map((message) => message.type),
    ["CHATGPT_HANDOFF_CHECK_TARGET"]
  );
  assert.equal(popup.elements.get("statusLabel").textContent, "No Target Conversation is available");
  assert.equal(popup.elements.get("traceStage").textContent, "copy-visible-export");
});

test("reports the injection stage when target checker recovery cannot inject scripts", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nInjection blocked",
    checkTargetRuntimeError: { message: "Could not establish connection. Receiving end does not exist." },
    checkTargetRuntimeErrorOnce: true,
    scriptingRuntimeError: { message: "Cannot access contents of the page." }
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), ["CHATGPT_HANDOFF_CHECK_TARGET"]);
  assert.deepEqual(popup.injectedScriptFiles, []);
  assert.equal(popup.elements.get("statusLabel").textContent, "ChatGPT Atlas is not supported");
  assert.equal(popup.elements.get("traceStage").textContent, "atlas-content-script-unsupported");
  assert.equal(popup.elements.get("actionsPanel").hidden, true);
});

test("reports the retry message stage when injected target checker still cannot be reached", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nRetry blocked",
    checkTargetRuntimeError: { message: "Could not establish connection. Receiving end does not exist." }
  });

  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), [
    "CHATGPT_HANDOFF_CHECK_TARGET",
    "CHATGPT_HANDOFF_CHECK_TARGET"
  ]);
  assert.deepEqual(popup.injectedScriptFiles, [
    "src/message-contract.js",
    "src/trace-context.js",
    "src/target-conversation.js",
    "src/conversation-export.js",
    "src/visible-conversation-extractor.js",
    "src/visible-conversation-exporter.js",
    "src/content-script.js"
  ]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Conversation Export is unavailable");
  assert.equal(popup.elements.get("traceStage").textContent, "retry-message-target-conversation");
  assert.equal(popup.elements.get("actionsPanel").hidden, true);
});

test("clears the Conversation Export and offers download recovery when both clipboard paths fail", async () => {
  const secretMarkdown = "# Export\n\nUser secret alice@example.com token-123";
  const popup = createPopupHarness({
    markdown: secretMarkdown,
    clipboardError: new Error("Clipboard rejected User secret alice@example.com token-123"),
    offscreenClipboardError: new Error("Offscreen clipboard rejected User secret alice@example.com token-123")
  });

  popup.elements.get("copyButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.clearedExportIds, ["visible-export-1"]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Copy Markdown failed");
  assert.match(popup.elements.get("statusDetail").textContent, /Download \.md/);
  assert.equal(popup.elements.get("traceStage").textContent, "copy-markdown-clipboard");
  assert.equal(popup.elements.get("actionsPanel").hidden, false);
  assert.equal(popup.elements.get("downloadButton").disabled, false);

  const visibleFailureText = [
    popup.elements.get("statusLabel").textContent,
    popup.elements.get("statusDetail").textContent,
    popup.elements.get("traceId").textContent,
    popup.elements.get("traceStage").textContent
  ].join("\n");
  assert.equal(visibleFailureText.includes("alice@example.com"), false);
  assert.equal(visibleFailureText.includes("token-123"), false);
  assert.equal(visibleFailureText.includes("User secret"), false);
});

test("falls back to background-managed offscreen clipboard when popup clipboard is rejected", async () => {
  const markdown = "# Export\n\nFallback copy";
  const popup = createPopupHarness({
    markdown,
    clipboardError: new Error("Popup clipboard rejected")
  });

  popup.elements.get("copyButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(popup.clipboardText, markdown);
  assert.equal(popup.offscreenClipboardText, markdown);
  assert.deepEqual(
    popup.runtimeMessages.map((message) => message.type),
    ["CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN"]
  );
  assert.deepEqual(popup.clearedExportIds, ["visible-export-1"]);
  assert.equal(popup.elements.get("statusLabel").textContent, "Markdown copied");
});

test("clears a created Conversation Export when chunk reading fails before delivery", async () => {
  const popup = createPopupHarness({
    markdown: "# Export\n\nUnreadable",
    readChunkFailure: true
  });

  popup.elements.get("downloadButton").click();
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(popup.sentMessages.map((message) => message.type), [
    "CHATGPT_HANDOFF_CHECK_TARGET",
    "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
    "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
    "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT"
  ]);
  assert.deepEqual(popup.clearedExportIds, ["visible-export-1"]);
  assert.equal(popup.downloads.length, 0);
  assert.equal(popup.elements.get("statusLabel").textContent, "Conversation Export is unavailable");
  assert.equal(popup.elements.get("traceStage").textContent, "read-visible-export-chunk");
});
