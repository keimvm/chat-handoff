(function exposeVisibleConversationExporter(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(
      require("./visible-conversation-extractor.js"),
      require("./conversation-export.js"),
      require("./message-contract.js")
    );
  } else {
    root.ChatGptHandoffVisibleConversationExporter = factory(
      root.ChatGptHandoffVisibleConversationExtractor,
      root.ChatGptHandoffConversationExport,
      root.ChatGptHandoffMessageContract
    );
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory(extractor, conversationExport, messageContract) {
  const turnSelector = "main [data-testid^='conversation-turn-']";
  const stages = messageContract.stages;

  async function createVisibleConversationExport(input) {
    if (hasInProgressAssistantResponse(input.document)) {
      return {
        ok: false,
        status: "blocked",
        reason: "Assistant response is still in progress",
        nextAction: "Wait for the Assistant response to finish, then export again.",
        stage: stages.createVisibleExport
      };
    }

    const exportedAt = String(input.exportedAt || new Date().toISOString());
    const conversation = await withLoadedOlderConversationTurns(input, (completeness) =>
      extractor.extractVisibleConversation({
        document: input.document,
        sourceUrl: input.sourceUrl,
        exportedAt,
        completeness
      })
    );

    return {
      ok: true,
      filename: createFilename(exportedAt),
      markdown: conversationExport.serializeConversationExport(conversation, {
        format: input.format
      })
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

  async function withLoadedOlderConversationTurns(input, callback) {
    const scrollRoot = findScrollRoot(input.document);
    if (!scrollRoot) {
      return callback(possibleMissingNotice());
    }

    const startingScrollTop = readScrollTop(scrollRoot);

    try {
      const completeness = await loadOlderConversationTurns(input, scrollRoot);
      return await callback(completeness);
    } finally {
      setScrollTop(scrollRoot, startingScrollTop);
    }
  }

  async function loadOlderConversationTurns(input, scrollRoot) {
    const maxScrollAttempts = readPositiveInteger(input.maxScrollAttempts, 8);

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
  }

  function findScrollRoot(documentRef) {
    if (!documentRef) {
      return null;
    }

    const turnElement = findFirstConversationTurn(documentRef);
    const turnScrollRoot = findScrollableAncestor(turnElement, documentRef);
    if (turnScrollRoot) {
      return turnScrollRoot;
    }

    return documentRef.scrollingElement || documentRef.documentElement || documentRef.body || null;
  }

  function findFirstConversationTurn(documentRef) {
    return typeof documentRef.querySelector === "function" ? documentRef.querySelector(turnSelector) : null;
  }

  function findScrollableAncestor(element, documentRef) {
    let current = element && element.parentElement;
    while (current) {
      if (isScrollableContainer(current, documentRef)) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }

  function isScrollableContainer(element, documentRef) {
    if (!element) {
      return false;
    }

    const scrollHeight = Math.max(0, Number(element.scrollHeight) || 0);
    const clientHeight = Math.max(0, Number(element.clientHeight) || 0);
    const hasScrollableHeight = scrollHeight > clientHeight + 1;
    if (!hasScrollableHeight) {
      return false;
    }

    const overflowY = readOverflowY(element, documentRef);
    if (overflowY) {
      return /auto|scroll|overlay/i.test(overflowY) || readScrollTop(element) > 0;
    }

    return true;
  }

  function readOverflowY(element, documentRef) {
    const view = documentRef && documentRef.defaultView;
    if (!view || typeof view.getComputedStyle !== "function") {
      return "";
    }

    const style = view.getComputedStyle(element);
    return style && String(style.overflowY || style.overflow || "");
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
