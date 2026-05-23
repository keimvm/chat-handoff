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
  async function createVisibleConversationExport(input) {
    if (hasInProgressAssistantResponse(input.document)) {
      return {
        ok: false,
        status: "blocked",
        reason: "Assistant response is still in progress",
        nextAction: "Wait for the Assistant response to finish, then export again.",
        stage: "create-visible-export"
      };
    }

    const exportedAt = String(input.exportedAt || new Date().toISOString());
    const completeness = await loadOlderConversationTurns(input);
    const conversation = extractor.extractVisibleConversation({
      document: input.document,
      sourceUrl: input.sourceUrl,
      exportedAt,
      completeness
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

  function hasInProgressAssistantResponse(documentRef) {
    if (!documentRef || typeof documentRef.querySelector !== "function") {
      return false;
    }

    return Boolean(documentRef.querySelector("[data-testid='stop-button'], [aria-label='Stop generating'], [aria-busy='true']"));
  }

  async function loadOlderConversationTurns(input) {
    const scrollRoot = findScrollRoot(input.document);
    if (!scrollRoot) {
      return possibleMissingNotice();
    }

    const startingScrollTop = readScrollTop(scrollRoot);
    const maxScrollAttempts = readPositiveInteger(input.maxScrollAttempts, 8);

    try {
      for (let attempt = 0; attempt < maxScrollAttempts; attempt += 1) {
        setScrollTop(scrollRoot, 0);
        await waitForConversationLoad(input);

        if (readScrollTop(scrollRoot) <= 0) {
          return {
            status: "confirmed-complete",
            notice: "All available Conversation Turns were loaded before export."
          };
        }
      }

      return possibleMissingNotice();
    } finally {
      setScrollTop(scrollRoot, startingScrollTop);
    }
  }

  function findScrollRoot(documentRef) {
    return documentRef && (documentRef.scrollingElement || documentRef.documentElement || documentRef.body) || null;
  }

  function readScrollTop(scrollRoot) {
    return Math.max(0, Number(scrollRoot && scrollRoot.scrollTop) || 0);
  }

  function setScrollTop(scrollRoot, top) {
    if (scrollRoot && typeof scrollRoot.scrollTo === "function") {
      scrollRoot.scrollTo({ top, behavior: "auto" });
      return;
    }
    scrollRoot.scrollTop = top;
  }

  function readPositiveInteger(value, fallback) {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  function waitForConversationLoad(input) {
    if (typeof input.waitForConversationLoad === "function") {
      return input.waitForConversationLoad();
    }

    return new Promise((resolve) => setTimeout(resolve, 250));
  }

  function possibleMissingNotice() {
    return {
      status: "possible-missing",
      notice: "Some older Conversation Turns may be missing because the page could not confirm full capture."
    };
  }

  return {
    createVisibleConversationExport
  };
});
