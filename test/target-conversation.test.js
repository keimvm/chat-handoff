const assert = require("node:assert/strict");
const test = require("node:test");

const {
  conversationTurnSelector,
  detectTargetConversation,
  findFirstConversationTurn,
  isSupportedTargetConversationUrl
} = require("../src/target-conversation.js");

function fakeDocument({ hasConversation = true } = {}) {
  return {
    querySelector(selector) {
      if (selector === conversationTurnSelector) {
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

test("detects a ChatGPT Project Conversation as ready", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/g/g-p-project123/c/abc123",
    document: fakeDocument()
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, "ready");
  assert.equal(result.sourceUrl, "https://chatgpt.com/g/g-p-project123/c/abc123");
});

test("identifies supported Target Conversation URLs", () => {
  assert.equal(isSupportedTargetConversationUrl("https://chatgpt.com/c/abc123"), true);
  assert.equal(isSupportedTargetConversationUrl("https://chatgpt.com/g/g-p-project123/c/abc123"), true);
  assert.equal(isSupportedTargetConversationUrl("https://chatgpt.com/g/g-custom-gpt/c/abc123"), false);
  assert.equal(isSupportedTargetConversationUrl("https://chatgpt.com/"), false);
  assert.equal(isSupportedTargetConversationUrl("not a url"), false);
});

test("finds the first Conversation Turn using the canonical selector", () => {
  const firstTurn = {};
  const documentRef = {
    querySelector(selector) {
      assert.equal(selector, conversationTurnSelector);
      return firstTurn;
    }
  };

  assert.equal(findFirstConversationTurn(documentRef), firstTurn);
});

test("rejects a ChatGPT Project Conversation URL without visible conversation turns", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/g/g-p-project123/c/abc123",
    document: fakeDocument({ hasConversation: false })
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "No conversation turns found");
  assert.equal(result.nextAction, "Open a ChatGPT conversation page with visible messages.");
});

test("rejects non-project GPT conversation paths", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/g/g-custom-gpt/c/abc123",
    document: fakeDocument()
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "Unsupported page");
});

test("rejects project workspace pages even when conversation-like DOM exists", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/g/g-p-project123/project",
    document: fakeDocument()
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "Unsupported page");
});

test("rejects pages that are not ChatGPT conversation pages", () => {
  const result = detectTargetConversation({
    url: "https://chatgpt.com/",
    document: fakeDocument()
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "Unsupported page");
  assert.equal(result.nextAction, "Open a ChatGPT conversation page with visible messages.");
});
