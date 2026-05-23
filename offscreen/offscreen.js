(function initializeOffscreenClipboard(root) {
  const messageContract = root.ChatGptHandoffMessageContract;

  root.chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || messageContract.getMessageRoute(message) !== "offscreen") {
      return false;
    }

    root.navigator.clipboard.writeText(message.markdown).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false })
    );
    return true;
  });
})(typeof globalThis !== "undefined" ? globalThis : this);
