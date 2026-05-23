const assert = require("node:assert/strict");
const test = require("node:test");

const { detectTargetConversation } = require("../src/target-conversation.js");

function fakeDocument({ hasConversation = true } = {}) {
  return {
    querySelector(selector) {
      if (selector === "main [data-testid^='conversation-turn-']") {
        return hasConversation ? {} : null;
      }
      return null;
    }
  };
}

test("detects an ordinary ChatGPT Target Conversation as ready", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/c/abc123",
    document: fakeDocument()
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "ready");
  assert.equal(result.sourceUrl, "https://chatgpt.com/c/abc123");
});

test("rejects pages that are not ordinary ChatGPT Target Conversations", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/",
    document: fakeDocument()
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "Unsupported page");
  assert.equal(result.nextAction, "Open an ordinary ChatGPT conversation page.");
});
