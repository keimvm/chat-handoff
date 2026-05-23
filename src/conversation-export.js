(function exposeConversationExport(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffConversationExport = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  function serializeConversationExport(conversation, options) {
    const format = options && options.format === "copy" ? "copy" : "download";
    const lines = format === "copy"
      ? ["## Conversation", ""]
      : [
        "# ChatGPT Conversation Export",
        "",
        "- Source: " + sanitizeMetadata(conversation.sourceUrl),
        "- Exported at: " + sanitizeMetadata(conversation.exportedAt),
        "",
        "## Conversation",
        ""
      ];

    for (const turn of conversation.turns || []) {
      lines.push("### " + roleLabel(turn.role), "", normalizeMarkdown(turn.markdown), "");
      lines.push(...serializeReferencedAttachments(turn.attachments));
    }

    return lines.join("\n");
  }

  function roleLabel(role) {
    return role === "assistant" ? "Assistant" : "User";
  }

  function sanitizeMetadata(value) {
    return String(value || "").replace(/[\r\n]+/g, " ").trim();
  }

  function serializeReferencedAttachments(attachments) {
    const lines = [];
    const normalizedAttachments = Array.isArray(attachments) ? attachments.map(normalizeReferencedAttachment).filter(Boolean) : [];
    if (normalizedAttachments.length === 0) {
      return lines;
    }

    lines.push("Referenced Attachments:");
    for (const attachment of normalizedAttachments) {
      lines.push("- " + attachmentLabel(attachment.kind) + ": " + attachment.name);
      if (attachment.altText) {
        lines.push("  - Alt text: " + attachment.altText);
      }
      if (attachment.caption) {
        lines.push("  - Caption: " + attachment.caption);
      }
      if (attachment.url) {
        lines.push("  - URL: " + attachment.url);
      }
    }
    lines.push("");
    return lines;
  }

  function normalizeReferencedAttachment(attachment) {
    if (!attachment || typeof attachment !== "object") {
      return null;
    }

    const name = sanitizeMetadata(attachment.name);
    if (!name) {
      return null;
    }

    return {
      kind: sanitizeMetadata(attachment.kind),
      name,
      altText: sanitizeMetadata(attachment.altText),
      caption: sanitizeMetadata(attachment.caption),
      url: sanitizeReferenceUrl(attachment.url)
    };
  }

  function attachmentLabel(kind) {
    return kind === "image" ? "Image" : "File";
  }

  function sanitizeReferenceUrl(value) {
    const url = sanitizeMetadata(value);
    if (!url || /^(?:data|blob):/i.test(url)) {
      return "";
    }
    return url;
  }

  function normalizeMarkdown(value) {
    return String(value || "").replace(/\r\n/g, "\n").trim();
  }

  return {
    serializeConversationExport
  };
});
