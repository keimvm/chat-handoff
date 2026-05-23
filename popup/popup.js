(function initializePopup(root) {
  const messageType = "CHATGPT_HANDOFF_CHECK_TARGET";

  document.addEventListener("DOMContentLoaded", () => {
    checkCurrentTarget();
  });

  function checkCurrentTarget() {
    setStatus("checking", "Checking target...", "");

    root.chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];

      if (!tab || !tab.id) {
        showFailure({
          reason: "No active tab found",
          nextAction: "Open an ordinary ChatGPT conversation page and try again.",
          stage: "query-active-tab"
        });
        return;
      }

      if (!isSupportedChatGptUrl(tab.url)) {
        showFailure({
          reason: "Unsupported page",
          nextAction: "Open an ordinary ChatGPT conversation page.",
          stage: "detect-target-conversation"
        });
        return;
      }

      root.chrome.tabs.sendMessage(tab.id, { type: messageType }, (response) => {
        const runtimeError = root.chrome.runtime.lastError;
        if (runtimeError) {
          showFailure({
            reason: "Target checker is unavailable",
            nextAction: "Reload the ChatGPT page and try again.",
            stage: "message-target-conversation"
          });
          return;
        }

        renderResult(response);
      });
    });
  }

  function renderResult(result) {
    if (result && result.ok) {
      hideTrace();
      setStatus("ready", "Target Conversation ready", "This page can be used by the next export action.");
      return;
    }

    if (result && result.traceContext) {
      setStatus(result.status || "failed", result.reason, result.nextAction);
      showTrace(result.traceContext);
      return;
    }

    showFailure({
      reason: "Target check failed",
      nextAction: "Reload the ChatGPT page and try again.",
      stage: "message-target-conversation"
    });
  }

  function showFailure(options) {
    const failure = root.ChatGptHandoffTraceContext.createFailureResult(options);
    setStatus("failed", failure.reason, failure.nextAction);
    showTrace(failure.traceContext);
  }

  function setStatus(state, label, detail) {
    document.querySelector(".status-panel").dataset.state = state;
    document.getElementById("statusLabel").textContent = label;
    document.getElementById("statusDetail").textContent = detail || "";
  }

  function showTrace(traceContext) {
    document.getElementById("traceId").textContent = traceContext.traceId;
    document.getElementById("traceStage").textContent = traceContext.stage;
    document.getElementById("tracePanel").hidden = false;
  }

  function hideTrace() {
    document.getElementById("tracePanel").hidden = true;
  }

  function isSupportedChatGptUrl(url) {
    try {
      const parsedUrl = new URL(url);
      return (
        (parsedUrl.hostname === "chatgpt.com" || parsedUrl.hostname === "chat.openai.com") &&
        /^\/c\/[^/]+\/?$/.test(parsedUrl.pathname)
      );
    } catch (_error) {
      return false;
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
