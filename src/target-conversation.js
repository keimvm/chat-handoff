(function exposeTargetConversation(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffTargetConversation = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  const openConversationAction = "Open a ChatGPT conversation page with visible messages.";
  const conversationTurnSelector = "main [data-testid^='conversation-turn-']";

  function detectTargetConversation(input) {
    const sourceUrl = String(input && input.url ? input.url : "");
    let parsedUrl;

    try {
      parsedUrl = new URL(sourceUrl);
    } catch (_error) {
      return unsupported(sourceUrl, "Unsupported page", openConversationAction);
    }

    if (!isSupportedParsedUrl(parsedUrl)) {
      return unsupported(sourceUrl, "Unsupported page", openConversationAction);
    }

    const documentRef = input && input.document;
    const hasConversationTurn = Boolean(findFirstConversationTurn(documentRef));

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

  function isSupportedTargetConversationUrl(url) {
    try {
      return isSupportedParsedUrl(new URL(String(url || "")));
    } catch (_error) {
      return false;
    }
  }

  function isSupportedParsedUrl(parsedUrl) {
    return isSupportedHost(parsedUrl.hostname) && isConversationPath(parsedUrl.pathname);
  }

  function findFirstConversationTurn(documentRef) {
    if (!documentRef || typeof documentRef.querySelector !== "function") {
      return null;
    }

    return documentRef.querySelector(conversationTurnSelector);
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
    conversationTurnSelector,
    detectTargetConversation,
    findFirstConversationTurn,
    isSupportedTargetConversationUrl
  };
});
