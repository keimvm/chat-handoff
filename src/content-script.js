(function registerContentScript(root) {
  const messageContract = root.ChatGptHandoffMessageContract;
  const messageTypes = messageContract.messageTypes;
  const stages = messageContract.stages;
  const exportsById = new Map();
  let nextExportId = 1;

  if (!root.chrome || !root.chrome.runtime || !root.chrome.runtime.onMessage) {
    return;
  }

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (
      !message ||
      messageContract.getMessageRoute(message) !== "content-script"
    ) {
      return false;
    }

    const targetConversation = root.ChatGptHandoffTargetConversation;
    const traceContext = root.ChatGptHandoffTraceContext;

    try {
      if (message.type === messageTypes.readVisibleExportChunk) {
        sendResponse(readExportChunk(message, traceContext));
        return true;
      }

      if (message.type === messageTypes.clearVisibleExport) {
        exportsById.delete(String(message.exportId || ""));
        sendResponse({ ok: true });
        return true;
      }

      const result = targetConversation.detectTargetConversation({
        url: root.location.href,
        document: root.document
      });

      if (result.ok && message.type === messageTypes.checkTarget) {
        sendResponse(result);
        return true;
      }

      if (result.ok && message.type === messageTypes.createVisibleExport) {
        const exporter = root.ChatGptHandoffVisibleConversationExporter;
        Promise.resolve()
          .then(() =>
            exporter.createVisibleConversationExport({
              document: root.document,
              sourceUrl: root.location.href,
              format: message.format
            })
          )
          .then((exportResult) => createStoredExport(exportResult, traceContext))
          .then(sendResponse)
          .catch(() => {
            sendResponse(
              traceContext.createFailureResult({
                reason: "Conversation Export creation failed",
                nextAction: "Reload the ChatGPT page and try again.",
                stage: stages.createVisibleExport
              })
            );
          });
        return true;
      }

      sendResponse({
        ...traceContext.createFailureResult({
          reason: result.reason,
          nextAction: result.nextAction,
          stage: stages.detectTargetConversation
        }),
        status: "unsupported",
        sourceUrl: result.sourceUrl
      });
    } catch (_error) {
      sendResponse(
        traceContext.createFailureResult({
          reason:
            message.type === messageTypes.createVisibleExport
              ? "Conversation Export creation failed"
              : "Target Conversation check failed",
          nextAction: "Reload the ChatGPT page and try again.",
          stage: message.type === messageTypes.createVisibleExport
            ? stages.createVisibleExport
            : stages.detectTargetConversation
        })
      );
    }

    return true;
  });

  function createStoredExport(exportResult, traceContext) {
    if (!exportResult || !exportResult.ok) {
      return traceContext.createFailureResult({
        reason: exportResult && exportResult.reason,
        nextAction: exportResult && exportResult.nextAction,
        stage: exportResult && exportResult.stage || stages.createVisibleExport
      });
    }

    const markdown = String(exportResult.markdown || "");
    const exportId = "visible-export-" + nextExportId;
    nextExportId += 1;
    exportsById.set(exportId, {
      filename: exportResult.filename,
      markdown
    });

    return {
      ok: true,
      exportId,
      filename: exportResult.filename,
      markdownLength: markdown.length
    };
  }

  function readExportChunk(message, traceContext) {
    const exportId = String(message.exportId || "");
    const storedExport = exportsById.get(exportId);
    if (!storedExport) {
      return traceContext.createFailureResult({
        reason: "Conversation Export is unavailable",
        nextAction: "Create the Conversation Export again.",
        stage: stages.readVisibleExportChunk
      });
    }

    const offset = Math.max(0, Number.parseInt(message.offset, 10) || 0);
    const requestedChunkSize = Math.max(1, Number.parseInt(message.chunkSize, 10) || messageContract.exportChunkSize);
    const chunkSize = Math.min(requestedChunkSize, messageContract.exportChunkSize);
    const nextOffset = Math.min(offset + chunkSize, storedExport.markdown.length);

    return {
      ok: true,
      exportId,
      offset,
      chunk: storedExport.markdown.slice(offset, nextOffset),
      nextOffset,
      done: nextOffset >= storedExport.markdown.length
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
