(function exposeMessageContract(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffMessageContract = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  const messageTypes = {
    checkTarget: "CHATGPT_HANDOFF_CHECK_TARGET",
    createVisibleExport: "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT",
    readVisibleExportChunk: "CHATGPT_HANDOFF_READ_VISIBLE_EXPORT_CHUNK",
    clearVisibleExport: "CHATGPT_HANDOFF_CLEAR_VISIBLE_EXPORT",
    copyMarkdownOffscreen: "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN",
    injectContentScripts: "CHATGPT_HANDOFF_INJECT_CONTENT_SCRIPTS",
    writeOffscreenClipboard: "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD"
  };

  const stages = {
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
  };

  const exportChunkSize = 16384;

  function createCheckTargetMessage() {
    return {
      type: messageTypes.checkTarget
    };
  }

  function createVisibleExportMessage(options) {
    return {
      type: messageTypes.createVisibleExport,
      format: options && options.format
    };
  }

  function createReadVisibleExportChunkMessage(options) {
    return {
      type: messageTypes.readVisibleExportChunk,
      exportId: options && options.exportId,
      offset: options && options.offset,
      chunkSize: options && options.chunkSize
    };
  }

  function createClearVisibleExportMessage(options) {
    return {
      type: messageTypes.clearVisibleExport,
      exportId: options && options.exportId
    };
  }

  function createCopyMarkdownOffscreenMessage(options) {
    return {
      type: messageTypes.copyMarkdownOffscreen,
      markdown: options && options.markdown
    };
  }

  function createInjectContentScriptsMessage(options) {
    return {
      type: messageTypes.injectContentScripts,
      tabId: options && options.tabId
    };
  }

  function createWriteOffscreenClipboardMessage(options) {
    return {
      type: messageTypes.writeOffscreenClipboard,
      markdown: options && options.markdown
    };
  }

  function getMessageRoute(message) {
    const messageType = message && message.type;
    if (
      messageType === messageTypes.checkTarget ||
      messageType === messageTypes.createVisibleExport ||
      messageType === messageTypes.readVisibleExportChunk ||
      messageType === messageTypes.clearVisibleExport
    ) {
      return "content-script";
    }

    if (
      messageType === messageTypes.copyMarkdownOffscreen ||
      messageType === messageTypes.injectContentScripts
    ) {
      return "background";
    }

    if (messageType === messageTypes.writeOffscreenClipboard) {
      return "offscreen";
    }

    return null;
  }

  return {
    messageTypes,
    stages,
    exportChunkSize,
    createCheckTargetMessage,
    createVisibleExportMessage,
    createReadVisibleExportChunkMessage,
    createClearVisibleExportMessage,
    createCopyMarkdownOffscreenMessage,
    createInjectContentScriptsMessage,
    createWriteOffscreenClipboardMessage,
    getMessageRoute
  };
});
