(function exposeConversationExport(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffConversationExport = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  function serializeConversationExport(conversation) {
    const lines = [
      "# ChatGPT Conversation Export",
      "",
      "- Source: " + sanitizeMetadata(conversation.sourceUrl),
      "- Exported at: " + sanitizeMetadata(conversation.exportedAt),
      "",
      "## Completeness Notice",
      "",
      normalizeMarkdown(conversation.completeness && conversation.completeness.notice),
      "",
      "## Conversation",
      ""
    ];

    for (const turn of conversation.turns || []) {
      lines.push("### " + roleLabel(turn.role), "", normalizeMarkdown(turn.markdown), "");
    }

    return lines.join("\n");
  }

  function roleLabel(role) {
    return role === "assistant" ? "Assistant" : "User";
  }

  function sanitizeMetadata(value) {
    return String(value || "").replace(/[\r\n]+/g, " ").trim();
  }

  function normalizeMarkdown(value) {
    return String(value || "").replace(/\r\n/g, "\n").trim();
  }

  return {
    serializeConversationExport
  };
});
