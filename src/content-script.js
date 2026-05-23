(function registerContentScript(root) {
  const checkTargetMessageType = "CHATGPT_HANDOFF_CHECK_TARGET";
  const createExportMessageType = "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT";

  if (!root.chrome || !root.chrome.runtime || !root.chrome.runtime.onMessage) {
    return;
  }

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || (message.type !== checkTargetMessageType && message.type !== createExportMessageType)) {
      return false;
    }

    const targetConversation = root.ChatGptHandoffTargetConversation;
    const traceContext = root.ChatGptHandoffTraceContext;

    try {
      const result = targetConversation.detectTargetConversation({
        url: root.location.href,
        document: root.document
      });

      if (result.ok && message.type === checkTargetMessageType) {
        sendResponse(result);
        return true;
      }

      if (result.ok && message.type === createExportMessageType) {
        const exporter = root.ChatGptHandoffVisibleConversationExporter;
        sendResponse(
          exporter.createVisibleConversationExport({
            document: root.document,
            sourceUrl: root.location.href
          })
        );
        return true;
      }

      sendResponse({
        ...traceContext.createFailureResult({
          reason: result.reason,
          nextAction: result.nextAction,
          stage: "detect-target-conversation"
        }),
        status: "unsupported",
        sourceUrl: result.sourceUrl
      });
    } catch (_error) {
      sendResponse(
        traceContext.createFailureResult({
          reason:
            message.type === createExportMessageType
              ? "Conversation Export creation failed"
              : "Target Conversation check failed",
          nextAction: "Reload the ChatGPT page and try again.",
          stage: message.type === createExportMessageType ? "create-visible-export" : "detect-target-conversation"
        })
      );
    }

    return true;
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
