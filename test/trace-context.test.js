const assert = require("node:assert/strict");
const test = require("node:test");

const { createTraceContext, createFailureResult } = require("../src/trace-context.js");

test("creates content-free Trace Context for unsupported pages", () => {
  const traceContext = createTraceContext({
    stage: "detect-target-conversation",
    randomBytes: () => new Uint8Array([0x12, 0x34, 0xab, 0xcd])
  });

  assert.equal(traceContext.stage, "detect-target-conversation");
  assert.equal(traceContext.traceId, "handoff-1234abcd");
});

test("failure result includes guidance and Trace Context without content", () => {
  const result = createFailureResult({
    reason: "Unsupported page",
    nextAction: "Open a ChatGPT conversation page with visible messages.",
    stage: "detect-target-conversation",
    randomBytes: () => new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]),
    unsafeDetails: "User prompt text alice@example.com secret-token"
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, "Unsupported page");
  assert.equal(result.nextAction, "Open a ChatGPT conversation page with visible messages.");
  assert.deepEqual(result.traceContext, {
    traceId: "handoff-aabbccdd",
    stage: "detect-target-conversation"
  });
  assert.equal(JSON.stringify(result).includes("alice@example.com"), false);
  assert.equal(JSON.stringify(result).includes("secret-token"), false);
  assert.equal(JSON.stringify(result).includes("User prompt text"), false);
});
