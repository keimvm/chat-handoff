(function initializePopup(root) {
  const messageContract = root.ChatGptHandoffMessageContract;
  const stages = messageContract.stages;
  const openConversationAction = "Open a ChatGPT conversation page with visible messages.";
  let activeTabId = null;

  document.addEventListener("DOMContentLoaded", () => {
    document.getElementById("copyButton").addEventListener("click", copyMarkdown);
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
          nextAction: openConversationAction,
          stage: stages.queryActiveTab
        });
        return;
      }

      if (!isSupportedChatGptUrl(tab.url)) {
        activeTabId = null;
        showFailure({
          reason: "Unsupported page",
          nextAction: openConversationAction,
          stage: stages.detectTargetConversation
        });
        return;
      }

      activeTabId = tab.id;
      checkTargetConversation(tab.id);
    });
  }

  async function checkTargetConversation(tabId) {
    try {
      renderResult(await sendMessageToTab(
        tabId,
        messageContract.createCheckTargetMessage(),
        stages.messageTargetConversation
      ));
    } catch (initialError) {
      try {
        await injectContentScripts(tabId);
        renderResult(
          await sendMessageToTab(
            tabId,
            messageContract.createCheckTargetMessage(),
            stages.retryMessageTargetConversation
          )
        );
      } catch (recoveryError) {
        activeTabId = null;
        showFailureResult(normalizeFailure(recoveryError, initialError));
      }
    }
  }

  function renderResult(result) {
    if (result && result.ok) {
      hideTrace();
      showActions();
      setStatus("ready", "Target Conversation ready", "This page can be used by the next export action.");
      return;
    }

    activeTabId = null;

    if (result && result.traceContext) {
      hideActions();
      setStatus(result.status || "failed", result.reason, result.nextAction);
      showTrace(result.traceContext);
      return;
    }

    showFailure({
      reason: "Target check failed",
      nextAction: "Reload the ChatGPT page and try again.",
      stage: stages.messageTargetConversation
    });
  }

  function showFailure(options) {
    hideActions();
    showFailureResult(root.ChatGptHandoffTraceContext.createFailureResult(options));
  }

  async function copyMarkdown() {
    if (!activeTabId) {
      showFailure({
        reason: "No Target Conversation is available",
        nextAction: openConversationAction,
        stage: stages.copyVisibleExport
      });
      return;
    }

    setActionsBusy(true);
    setStatus("checking", "Copying Markdown...", "");

    try {
      const exportResult = await runVisibleMarkdownLifecycle({
        stage: stages.copyVisibleExport,
        format: "copy",
        deliver({ markdown }) {
          return copyMarkdownToClipboard(markdown);
        }
      });
      hideTrace();
      showActions();
      setStatus("ready", "Markdown copied", exportResult.filename);
    } catch (failure) {
      const normalizedFailure = normalizeFailure(failure, {
        reason: "Copy Markdown failed",
        nextAction: "Try Download .md or reload the ChatGPT page and try again.",
        stage: stages.copyVisibleExport
      });
      showFailureResult(normalizedFailure);
      if (normalizedFailure.traceContext && normalizedFailure.traceContext.stage === stages.copyMarkdownClipboard) {
        showActions();
      }
    } finally {
      setActionsBusy(false);
    }
  }

  async function downloadMarkdown() {
    if (!activeTabId) {
      showFailure({
        reason: "No Target Conversation is available",
        nextAction: openConversationAction,
        stage: stages.downloadVisibleExport
      });
      return;
    }

    setActionsBusy(true);
    setStatus("checking", "Preparing download...", "");

    try {
      const exportResult = await runVisibleMarkdownLifecycle({
        stage: stages.downloadVisibleExport,
        format: "download",
        deliver({ filename, markdown }) {
          startDownload({
            filename,
            markdown
          });
        }
      });
      hideTrace();
      showActions();
      setStatus("ready", "Download started", exportResult.filename);
    } catch (failure) {
      showFailureResult(normalizeFailure(failure, {
        reason: "Conversation Export is unavailable",
        nextAction: "Reload the ChatGPT page and try again.",
        stage: stages.downloadVisibleExport
      }));
    } finally {
      setActionsBusy(false);
    }
  }

  async function runVisibleMarkdownLifecycle(options) {
    let exportId = null;

    try {
      const exportResult = await createVisibleExport(options.stage, options.format);
      exportId = exportResult.exportId;
      const markdown = await readVisibleExport(exportId);
      await options.deliver({
        filename: exportResult.filename,
        markdown
      });
      return exportResult;
    } finally {
      await clearVisibleExport(exportId);
    }
  }

  async function createVisibleExport(stage, format) {
    const response = await sendMessageToActiveTab(messageContract.createVisibleExportMessage({
      format
    }), stage);
    if (!response || !response.ok) {
      throw response;
    }
    return response;
  }

  async function readVisibleExport(exportId) {
    let markdown = "";
    let offset = 0;

    while (true) {
      const response = await sendMessageToActiveTab(messageContract.createReadVisibleExportChunkMessage({
        exportId,
        offset,
        chunkSize: messageContract.exportChunkSize
      }), stages.readVisibleExportChunk);

      if (!response || !response.ok) {
        throw response;
      }

      markdown += response.chunk || "";
      offset = response.nextOffset;

      if (response.done) {
        return markdown;
      }
    }
  }

  async function clearVisibleExport(exportId) {
    if (!exportId) {
      return;
    }

    try {
      await sendMessageToActiveTab(messageContract.createClearVisibleExportMessage({
        exportId
      }), stages.clearVisibleExport);
    } catch (_error) {
      // Nothing user-actionable remains after copy/download has already finished or failed.
    }
  }

  async function copyMarkdownToClipboard(markdown) {
    try {
      await root.navigator.clipboard.writeText(markdown);
      return;
    } catch (_error) {
      await copyMarkdownOffscreen(markdown);
    }
  }

  function copyMarkdownOffscreen(markdown) {
    return new Promise((resolve, reject) => {
      root.chrome.runtime.sendMessage(messageContract.createCopyMarkdownOffscreenMessage({
        markdown
      }), (response) => {
        const runtimeError = root.chrome.runtime.lastError;
        if (runtimeError || !response || !response.ok) {
          reject(root.ChatGptHandoffTraceContext.createFailureResult({
            reason: "Copy Markdown failed",
            nextAction: "Download .md to save this Conversation Export, or reload the ChatGPT page and try again.",
            stage: stages.copyMarkdownClipboard
          }));
          return;
        }

        resolve();
      });
    });
  }

  function sendMessageToActiveTab(message, stage) {
    return sendMessageToTab(activeTabId, message, stage);
  }

  function sendMessageToTab(tabId, message, stage) {
    return new Promise((resolve, reject) => {
      root.chrome.tabs.sendMessage(tabId, message, (response) => {
        const runtimeError = root.chrome.runtime.lastError;
        if (runtimeError) {
          reject(root.ChatGptHandoffTraceContext.createFailureResult({
            reason: "Conversation Export is unavailable",
            nextAction: "Reload the ChatGPT page and try again.",
            stage
          }));
          return;
        }

        resolve(response);
      });
    });
  }

  function injectContentScripts(tabId) {
    return new Promise((resolve, reject) => {
      root.chrome.runtime.sendMessage(messageContract.createInjectContentScriptsMessage({
        tabId
      }), (response) => {
        const runtimeError = root.chrome.runtime.lastError;
        if (!runtimeError && response && response.ok) {
          resolve();
          return;
        }

        reject(root.ChatGptHandoffTraceContext.createFailureResult({
          reason: response && response.reason || "Target checker injection failed",
          nextAction: response && response.nextAction || "Reload the extension and the ChatGPT page, then try again.",
          stage: response && response.stage || stages.injectContentScripts
        }));
      });
    });
  }

  function normalizeFailure(failure, fallback) {
    if (failure && failure.traceContext) {
      return failure;
    }

    return root.ChatGptHandoffTraceContext.createFailureResult(fallback);
  }

  function showFailureResult(failure) {
    hideActions();
    setStatus(failure.status || "failed", failure.reason, failure.nextAction);
    showTrace(failure.traceContext);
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

  function setActionsBusy(isBusy) {
    document.getElementById("copyButton").disabled = isBusy;
    document.getElementById("downloadButton").disabled = isBusy;
  }

  function isSupportedChatGptUrl(url) {
    try {
      const parsedUrl = new URL(url);
      return (
        (parsedUrl.hostname === "chatgpt.com" || parsedUrl.hostname === "chat.openai.com") &&
        (/^\/c\/[^/]+\/?$/.test(parsedUrl.pathname) ||
          /^\/g\/g-p-[^/]+\/c\/[^/]+\/?$/.test(parsedUrl.pathname))
      );
    } catch (_error) {
      return false;
    }
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
