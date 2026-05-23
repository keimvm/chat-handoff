(function initializePopup(root) {
  const checkTargetMessageType = "CHATGPT_HANDOFF_CHECK_TARGET";
  const createExportMessageType = "CHATGPT_HANDOFF_CREATE_VISIBLE_EXPORT";
  let activeTabId = null;

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("downloadButton").addEventListener("click", downloadMarkdown);
    checkCurrentTarget();
  });

  function checkCurrentTarget() {
    setStatus("checking", "Checking target...", "");

    root.chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs && tabs[0];

      if (!tab || !tab.id) {
        activeTabId = null;
        showFailure({
          reason: "No active tab found",
          nextAction: "Open an ordinary ChatGPT conversation page and try again.",
          stage: "query-active-tab"
        });
        return;
      }

      if (!isSupportedChatGptUrl(tab.url)) {
        activeTabId = null;
        showFailure({
          reason: "Unsupported page",
          nextAction: "Open an ordinary ChatGPT conversation page.",
          stage: "detect-target-conversation"
        });
        return;
      }

      activeTabId = tab.id;
      root.chrome.tabs.sendMessage(tab.id, { type: checkTargetMessageType }, (response) => {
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
      showActions();
      setStatus("ready", "Target Conversation ready", "This page can be used by the next export action.");
      return;
    }

    if (result && result.traceContext) {
      hideActions();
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
    hideActions();
    const failure = root.ChatGptHandoffTraceContext.createFailureResult(options);
    setStatus("failed", failure.reason, failure.nextAction);
    showTrace(failure.traceContext);
  }

  function downloadMarkdown() {
    if (!activeTabId) {
      showFailure({
        reason: "No Target Conversation is available",
        nextAction: "Open an ordinary ChatGPT conversation page and try again.",
        stage: "download-visible-export"
      });
      return;
    }

    setDownloadBusy(true);
    setStatus("checking", "Preparing download...", "");

    root.chrome.tabs.sendMessage(activeTabId, { type: createExportMessageType }, (response) => {
      const runtimeError = root.chrome.runtime.lastError;
      setDownloadBusy(false);

      if (runtimeError) {
        showFailure({
          reason: "Conversation Export is unavailable",
          nextAction: "Reload the ChatGPT page and try again.",
          stage: "download-visible-export"
        });
        return;
      }

      if (!response || !response.ok) {
        renderResult(response);
        return;
      }

      startDownload(response);
      hideTrace();
      showActions();
      setStatus("ready", "Download started", response.filename);
    });
  }

  function startDownload(exportResult) {
    const blob = new Blob([exportResult.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = exportResult.filename || "chatgpt-conversation.md";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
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

  function showActions() {
    document.getElementById("actionsPanel").hidden = false;
  }

  function hideActions() {
    document.getElementById("actionsPanel").hidden = true;
  }

  function setDownloadBusy(isBusy) {
    document.getElementById("downloadButton").disabled = isBusy;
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
