(function exposeVisibleConversationExporter(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./visible-conversation-extractor.js"), require("./conversation-export.js"));
  } else {
    root.ChatGptHandoffVisibleConversationExporter = factory(
      root.ChatGptHandoffVisibleConversationExtractor,
      root.ChatGptHandoffConversationExport
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory(extractor, conversationExport) {
  function createVisibleConversationExport(input) {
    const exportedAt = String(input.exportedAt || new Date().toISOString());
    const conversation = extractor.extractVisibleConversation({
      document: input.document,
      sourceUrl: input.sourceUrl,
      exportedAt
    });

    return {
      ok: true,
      filename: createFilename(exportedAt),
      markdown: conversationExport.serializeConversationExport(conversation)
    };
  }

  function createFilename(exportedAt) {
    const safeTimestamp = String(exportedAt).replace(/[^0-9A-Za-z]+/g, "-").replace(/-$/, "");
    return "chatgpt-conversation-" + safeTimestamp + ".md";
  }

  return {
    createVisibleConversationExport
  };
});
