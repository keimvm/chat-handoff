const assert = require("node:assert/strict");
const test = require("node:test");

const clipboardDelivery = require("../src/clipboard-delivery.js");

function createDeliveryHarness(options = {}) {
  const runtimeMessages = [];
  let clipboardText = null;

  const root = {
    navigator: {
      clipboard: {
        writeText(text) {
          clipboardText = text;
          if (options.clipboardError) {
            return Promise.reject(options.clipboardError);
          }
          return Promise.resolve();
        }
      }
    },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(message, callback) {
          runtimeMessages.push(message);
          if (options.offscreenClipboardError) {
            callback({ ok: false });
            return;
          }
          callback({ ok: true });
        }
      }
    },
    ChatGptHandoffMessageContract: require("../src/message-contract.js"),
    ChatGptHandoffTraceContext: require("../src/trace-context.js")
  };

  return {
    delivery: clipboardDelivery.createClipboardDelivery(root),
    runtimeMessages,
    get clipboardText() {
      return clipboardText;
    }
  };
}

test("delivers a Conversation Copy through popup clipboard without offscreen fallback", async () => {
  const markdown = "## Conversation\n\n### User\n\nCopy this";
  const harness = createDeliveryHarness();

  await harness.delivery.deliverConversationCopy(markdown);

  assert.equal(harness.clipboardText, markdown);
  assert.deepEqual(harness.runtimeMessages, []);
});

test("falls back to background-managed offscreen clipboard when popup clipboard is rejected", async () => {
  const markdown = "## Conversation\n\n### Assistant\n\nFallback copy";
  const harness = createDeliveryHarness({
    clipboardError: new Error("Popup clipboard rejected")
  });

  await harness.delivery.deliverConversationCopy(markdown);

  assert.equal(harness.clipboardText, markdown);
  assert.deepEqual(harness.runtimeMessages, [
    {
      type: "CHATGPT_HANDOFF_COPY_MARKDOWN_OFFSCREEN",
      markdown
    }
  ]);
});

test("normalizes both clipboard path failures to a content-free failure result", async () => {
  const markdown = "## Conversation\n\n### User\n\nalice@example.com token-123";
  const harness = createDeliveryHarness({
    clipboardError: new Error("Popup rejected alice@example.com token-123"),
    offscreenClipboardError: new Error("Offscreen rejected alice@example.com token-123")
  });

  await assert.rejects(
    harness.delivery.deliverConversationCopy(markdown),
    (failure) => {
      assert.equal(failure.ok, false);
      assert.equal(failure.status, "failed");
      assert.equal(failure.reason, "Copy Markdown failed");
      assert.match(failure.nextAction, /Download \.md/);
      assert.equal(failure.traceContext.stage, "copy-markdown-clipboard");

      const failureText = JSON.stringify(failure);
      assert.equal(failureText.includes("alice@example.com"), false);
      assert.equal(failureText.includes("token-123"), false);
      return true;
    }
  );
});
