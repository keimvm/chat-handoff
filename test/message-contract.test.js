const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const contract = require("../src/message-contract.js");

test("defines Message Flow literals and payload builders", () => {
  assert.deepEqual(contract.messageTypes, {
    checkTarget: "CHATGPT_HANDOFF_CHECK_TARGET",
    createVisibleExport: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
    readVisibleExportChunk: "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
    clearVisibleExport: "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT",
    copyMarkdownOffscreen: "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN",
    injectContentScripts: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
    writeOffscreenClipboard: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD"
  });
  assert.equal(contract.exportChunkSize, 16384);
  assert.deepEqual(contract.createCheckTargetMessage(), {
    type: "CHATGPT_HANDOFF_CHECK_TARGET"
  });
  assert.deepEqual(contract.createVisibleExportMessage({ format: "copy" }), {
    type: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
    format: "copy"
  });
  assert.deepEqual(contract.createReadVisibleExportChunkMessage({
    exportId: "visible-export-1",
    offset: 4096,
    chunkSize: 16384
  }), {
    type: "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
    exportId: "visible-export-1",
    offset: 4096,
    chunkSize: 16384
  });
  assert.deepEqual(contract.createClearVisibleExportMessage({ exportId: "visible-export-1" }), {
    type: "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT",
    exportId: "visible-export-1"
  });
  assert.deepEqual(contract.createCopyMarkdownOffscreenMessage({ markdown: "# Export" }), {
    type: "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN",
    markdown: "# Export"
  });
  assert.deepEqual(contract.createInjectContentScriptsMessage({ tabId: 42 }), {
    type: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
    tabId: 42
  });
  assert.deepEqual(contract.createWriteOffscreenClipboardMessage({ markdown: "# Export" }), {
    type: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD",
    markdown: "# Export"
  });
});

test("routes known Message Flow messages by runtime and defines shared stages", () => {
  assert.deepEqual(contract.stages, {
    queryActiveTab: "query-active-tab",
    detectTargetConversation: "detect-target-conversation",
    messageTargetConversation: "message-target-conversation",
    retryMessageTargetConversation: "retry-message-target-conversation",
    createVisibleExport: "create-visible-export",
    copyVisibleExport: "copy-visible-export",
    downloadVisibleExport: "download-visible-export",
    readVisibleExportChunk: "read-visible-export-chunk",
    clearVisibleExport: "clear-visible-export",
    copyMarkdownClipboard: "copy-markdown-clipboard",
    injectContentScripts: "inject-content-scripts",
    atlasContentScriptUnsupported: "atlas-content-script-unsupported"
  });

  assert.equal(contract.getMessageRoute(contract.createCheckTargetMessage()), "content-script");
  assert.equal(contract.getMessageRoute(contract.createVisibleExportMessage({ format: "copy" })), "content-script");
  assert.equal(
    contract.getMessageRoute(contract.createReadVisibleExportChunkMessage({
      exportId: "visible-export-1",
      offset: 0,
      chunkSize: contract.exportChunkSize
    })),
    "content-script"
  );
  assert.equal(contract.getMessageRoute(contract.createClearVisibleExportMessage({ exportId: "visible-export-1" })), "content-script");
  assert.equal(contract.getMessageRoute(contract.createCopyMarkdownOffscreenMessage({ markdown: "# Export" })), "background");
  assert.equal(contract.getMessageRoute(contract.createInjectContentScriptsMessage({ tabId: 42 })), "background");
  assert.equal(contract.getMessageRoute(contract.createWriteOffscreenClipboardMessage({ markdown: "# Export" })), "offscreen");
  assert.equal(contract.getMessageRoute({ type: "UNKNOWN" }), null);
  assert.equal(contract.getMessageRoute(null), null);
});

test("runtime modules use the Message Flow contract instead of hard-coded message literals or stages", () => {
  const runtimeFiles = [
    "../popup/popup.js",
    "../src/clipboard-delivery.js",
    "../src/content-script.js",
    "../src/background.js",
    "../src/visible-conversation-exporter.js",
    "../offscreen/offscreen.js"
  ];
  const contractLiterals = [
    ...Object.values(contract.messageTypes),
    ...Object.values(contract.stages)
  ];

  for (const runtimeFile of runtimeFiles) {
    const source = fs.readFileSync(path.resolve(__dirname, runtimeFile), "utf8");
    for (const literal of contractLiterals) {
      assert.equal(source.includes(literal), false, `${runtimeFile} contains ${literal}`);
    }
  }
});

test("extension runtimes load the Message Flow contract before message users", () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../manifest.json"), "utf8"));
  assert.equal(manifest.content_scripts[0].js[0], "src/message-contract.js");

  const popupHtml = fs.readFileSync(path.resolve(__dirname, "../popup/popup.html"), "utf8");
  assert.ok(
    popupHtml.indexOf("../src/message-contract.js") < popupHtml.indexOf("popup.js"),
    "popup contract script must load before popup.js"
  );
  assert.ok(
    popupHtml.indexOf("../src/message-contract.js") < popupHtml.indexOf("../src/clipboard-delivery.js"),
    "popup contract script must load before clipboard-delivery.js"
  );
  assert.ok(
    popupHtml.indexOf("../src/trace-context.js") < popupHtml.indexOf("../src/clipboard-delivery.js"),
    "popup trace context script must load before clipboard-delivery.js"
  );
  assert.ok(
    popupHtml.indexOf("../src/clipboard-delivery.js") < popupHtml.indexOf("popup.js"),
    "popup clipboard delivery script must load before popup.js"
  );

  const offscreenHtml = fs.readFileSync(path.resolve(__dirname, "../offscreen/offscreen.html"), "utf8");
  assert.ok(
    offscreenHtml.indexOf("../src/message-contract.js") < offscreenHtml.indexOf("offscreen.js"),
    "offscreen contract script must load before offscreen.js"
  );

  const backgroundSource = fs.readFileSync(path.resolve(__dirname, "../src/background.js"), "utf8");
  assert.match(backgroundSource, /importScripts\("message-contract\.js"\)/);
});
