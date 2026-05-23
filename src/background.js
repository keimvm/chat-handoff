(function initializeBackground(root) {
  if (typeof root.importScripts === "function" && !root.ChatGptHandoffMessageContract) {
    root.importScripts("message-contract.js");
  }

  const messageContract = root.ChatGptHandoffMessageContract;
  const messageTypes = messageContract.messageTypes;
  const stages = messageContract.stages;
  const offscreenDocumentPath = "offscreen/offscreen.html";
  const contentScriptFiles = [
    "src/message-contract.js",
    "src/trace-context.js",
    "src/target-conversation.js",
    "src/conversation-export.js",
    "src/visible-conversation-extractor.js",
    "src/visible-conversation-exporter.js",
    "src/content-script.js"
  ];

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) {
      return false;
    }

    if (message.type === messageTypes.copyMarkdownOffscreen) {
      copyMarkdownOffscreen(message.markdown).then(
        () => sendResponse({ ok: true }),
        () => sendResponse({ ok: false })
      );
      return true;
    }

    if (message.type === messageTypes.injectContentScripts) {
      injectContentScripts(message.tabId).then(
        () => sendResponse({ ok: true }),
        (error) => sendResponse({
          ok: false,
          reason: "ChatGPT Atlas is not supported",
          nextAction: createUnsupportedAtlasAction(error),
          stage: stages.atlasContentScriptUnsupported
        })
      );
      return true;
    }

    return false;
  });

  async function copyMarkdownOffscreen(markdown) {
    await ensureOffscreenDocument();
    await sendOffscreenClipboardMessage(markdown);
  }

  async function ensureOffscreenDocument() {
    const documentUrl = root.chrome.runtime.getURL(offscreenDocumentPath);
    const contexts = await root.chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [documentUrl]
    });

    if (contexts.length > 0) {
      return;
    }

    await root.chrome.offscreen.createDocument({
      url: offscreenDocumentPath,
      reasons: ["CLIPBOARD"],
      justification: "Copy a Conversation Export when popup clipboard access is blocked."
    });
  }

  function sendOffscreenClipboardMessage(markdown) {
    return new Promise((resolve, reject) => {
      root.chrome.runtime.sendMessage(messageContract.createWriteOffscreenClipboardMessage({
        markdown
      }), (response) => {
        if (response && response.ok) {
          resolve();
          return;
        }

        reject(new Error("Offscreen clipboard write failed"));
      });
    });
  }

  async function injectContentScripts(tabId) {
    if (!root.chrome.scripting || typeof root.chrome.scripting.executeScript !== "function") {
      throw new Error("Scripting API is unavailable");
    }

    try {
      await injectContentScriptFiles(tabId, false);
      return;
    } catch (mainFrameError) {
      try {
        await injectContentScriptFiles(tabId, true);
        return;
      } catch (allFramesError) {
        throw new Error(
          [
            "main frame: " + formatErrorMessage(mainFrameError),
            "all frames: " + formatErrorMessage(allFramesError)
          ].join("; ")
        );
      }
    }
  }

  async function injectContentScriptFiles(tabId, allFrames) {
    for (const file of contentScriptFiles) {
      try {
        await root.chrome.scripting.executeScript({
          target: allFrames ? { tabId, allFrames: true } : { tabId },
          files: [file]
        });
      } catch (error) {
        throw new Error(`${file}: ${error && error.message ? error.message : String(error)}`);
      }
    }
  }

  function createUnsupportedAtlasAction(error) {
    const message = formatErrorMessage(error);
    if (!message) {
      return "Use Chrome or Edge for Conversation Export.";
    }

    return `Use Chrome or Edge for Conversation Export. Atlas reported: ${message}`;
  }

  function formatErrorMessage(error) {
    return String(error && error.message ? error.message : error || "").trim();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
