(function registerContentScript(root) {
  const messageType = "CHATGPT_HANDOFF_CHECK_TARGET";

  if (!root.chrome || !root.chrome.runtime || !root.chrome.runtime.onMessage) {
    return;
  }

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== messageType) {
      return false;
    }

    const targetConversation = root.ChatGptHandoffTargetConversation;
    const traceContext = root.ChatGptHandoffTraceContext;

    try {
      const result = targetConversation.detectTargetConversation({
        url: root.location.href,
        document: root.document
      });

      if (result.ok) {
        sendResponse(result);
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
          reason: "Target Conversation check failed",
          nextAction: "Reload the ChatGPT page and try again.",
          stage: "detect-target-conversation"
        })
      );
    }

    return true;
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
