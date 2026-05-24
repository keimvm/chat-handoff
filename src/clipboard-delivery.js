(function exposeClipboardDelivery(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = {
      createClipboardDelivery: factory
    };
  } else {
    root.ChatGptHandoffClipboardDelivery = factory(root);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory(root) {
  const messageContract = root.ChatGptHandoffMessageContract;
  const traceContext = root.ChatGptHandoffTraceContext;

  async function deliverConversationCopy(markdown) {
    try {
      await root.navigator.clipboard.writeText(markdown);
    } catch (_error) {
      try {
        await copyMarkdownOffscreen(markdown);
      } catch (_offscreenError) {
        throw createClipboardFailure();
      }
    }
  }

  function copyMarkdownOffscreen(markdown) {
    return new Promise((resolve, reject) => {
      root.chrome.runtime.sendMessage(messageContract.createCopyMarkdownOffscreenMessage({
        markdown
      }), (response) => {
        const runtimeError = root.chrome.runtime.lastError;
        if (runtimeError || !response || !response.ok) {
          reject(new Error("Offscreen clipboard write failed"));
          return;
        }

        resolve();
      });
    });
  }

  function createClipboardFailure() {
    return traceContext.createFailureResult({
      reason: "Copy Markdown failed",
      nextAction: "Download .md to save this Conversation Export, or reload the ChatGPT page and try again.",
      stage: messageContract.stages.copyMarkdownClipboard
    });
  }

  return {
    deliverConversationCopy
  };
});
