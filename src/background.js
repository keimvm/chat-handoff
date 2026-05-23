(function initializeBackground(root) {
  const copyMarkdownOffscreenMessageType = "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN";
  const writeOffscreenClipboardMessageType = "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD";
  const offscreenDocumentPath = "offscreen/offscreen.html";

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== copyMarkdownOffscreenMessageType) {
      return false;
    }

    copyMarkdownOffscreen(message.markdown).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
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
      root.chrome.runtime.sendMessage({
        type: writeOffscreenClipboardMessageType,
        markdown
      }, (response) => {
        if (response && response.ok) {
          resolve();
          return;
        }

        reject(new Error("Offscreen clipboard write failed"));
      });
    });
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
