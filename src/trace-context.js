(function exposeTraceContext(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.ChatGptHandoffTraceContext = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function factory() {
  function createTraceContext(options) {
    const stage = String(options && options.stage ? options.stage : "unknown");
    const bytes = getTraceBytes(options && options.randomBytes);

    return {
      traceId: "handoff-" + toHex(bytes),
      stage
    };
  }

  function createFailureResult(options) {
    const traceContext = createTraceContext({
      stage: options && options.stage,
      randomBytes: options && options.randomBytes
    });

    return {
      ok: false,
      status: "failed",
      reason: String(options && options.reason ? options.reason : "Export failed"),
      nextAction: String(options && options.nextAction ? options.nextAction : "Try again or use Download .md."),
      traceContext
    };
  }

  function getTraceBytes(randomBytes) {
    if (typeof randomBytes === "function") {
      return Array.from(randomBytes(4)).slice(0, 4);
    }

    if (
      typeof globalThis !== "undefined" &&
      globalThis.crypto &&
      typeof globalThis.crypto.getRandomValues === "function"
    ) {
      return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(4)));
    }

    return [Date.now() & 0xff, (Date.now() >> 8) & 0xff, Math.floor(Math.random() * 256), Math.floor(Math.random() * 256)];
  }

  function toHex(bytes) {
    return bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  return {
    createTraceContext,
    createFailureResult
  };
});
