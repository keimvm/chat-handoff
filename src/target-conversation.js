(function exposeTargetConversation(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffTargetConversation = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  const openConversationAction = "Open a ChatGPT conversation page with visible messages.";

  function detectTargetConversation(input) {
    const sourceUrl = String(input && input.url ? input.url : "");
    let parsedUrl;

    try {
      parsedUrl = new URL(sourceUrl);
    } catch (_error) {
      return unsupported(sourceUrl, "Unsupported page", openConversationAction);
    }

    if (!isSupportedHost(parsedUrl.hostname) || !isConversationPath(parsedUrl.pathname)) {
      return unsupported(sourceUrl, "Unsupported page", openConversationAction);
    }

    const documentRef = input && input.document;
    const hasConversationTurn = Boolean(
      documentRef &&
        typeof documentRef.querySelector === "function" &&
        documentRef.querySelector("main [data-testid^='conversation-turn-']")
    );

    if (!hasConversationTurn) {
      return unsupported(sourceUrl, "No conversation turns found", openConversationAction);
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
    return /^\/c\/[^/]+\/?$/.test(pathname) || /^\/g\/g-p-[^/]+\/c\/[^/]+\/?$/.test(pathname);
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
