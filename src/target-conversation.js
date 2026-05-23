(function exposeTargetConversation(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffTargetConversation = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  function detectTargetConversation(input) {
    const sourceUrl = String(input && input.url ? input.url : "");
    let parsedUrl;

    try {
      parsedUrl = new URL(sourceUrl);
    } catch (_error) {
      return unsupported(sourceUrl, "Unsupported page", "Open an ordinary ChatGPT conversation page.");
    }

    if (!isSupportedHost(parsedUrl.hostname) || !isConversationPath(parsedUrl.pathname)) {
      return unsupported(sourceUrl, "Unsupported page", "Open an ordinary ChatGPT conversation page.");
    }

    const documentRef = input && input.document;
    const hasConversationTurn = Boolean(
      documentRef &&
        typeof documentRef.querySelector === "function" &&
        documentRef.querySelector("main [data-testid^='conversation-turn-']")
    );

    if (!hasConversationTurn) {
      return unsupported(sourceUrl, "No conversation turns found", "Open a ChatGPT conversation with visible messages.");
    }

    return {
      ok: true,
      status: "ready",
      sourceUrl
    };
  }

  function isSupportedHost(hostname) {
    return hostname === "chatgpt.com" || hostname === "chat.openai.com";
  }

  function isConversationPath(pathname) {
    return /^\/c\/[^/]+\/?$/.test(pathname);
  }

  function unsupported(sourceUrl, reason, nextAction) {
    return {
      ok: false,
      status: "unsupported",
      sourceUrl,
      reason,
      nextAction
    };
  }

  return {
    detectTargetConversation
  };
});
