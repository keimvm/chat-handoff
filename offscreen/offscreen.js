(function initializeOffscreenClipboard(root) {
  const writeOffscreenClipboardMessageType = "CHATGPT_HANDOFF_WRITE_OFFSCREEN_CLIPBOARD";

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== writeOffscreenClipboardMessageType) {
      return false;
    }

    root.navigator.clipboard.writeText(message.markdown).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
