import { CaptureError, captureLimits, failures, warnings } from "../core/conversation";
import type { CaptureResult } from "../content/capture";
import { chunkSize } from "./transfer";

export const tabChannel = "handoff.capture";
export const clipboardChannel = "handoff.clipboard";

export type Command =
  | { type: "check"; source: string }
  | { type: "capture"; includeAttachments: boolean }
  | { type: "prepare"; id: number; partial: boolean }
  | { type: "read"; id: number; offset: number }
  | { type: "verify" | "clear" | "write"; id: number }
  | { type: "begin"; id: number; length: number }
  | { type: "append"; id: number; offset: number; chunk: string };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function integer(value: unknown, min = 1): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

export function validCommand(value: unknown): value is Command {
  if (!record(value)) return false;
  if (value.type === "check") return typeof value.source === "string";
  if (value.type === "capture") return typeof value.includeAttachments === "boolean";
  if (!integer(value.id)) return false;
  switch (value.type) {
    case "prepare": return typeof value.partial === "boolean";
    case "read": return integer(value.offset, 0);
    case "begin": return integer(value.length);
    case "append": return integer(value.offset, 0) && typeof value.chunk === "string" &&
      value.chunk.length > 0 && value.chunk.length <= chunkSize;
    case "verify":
    case "clear":
    case "write": return true;
    default: return false;
  }
}

export function captureReport(value: unknown): Exclude<CaptureResult, { state: "abort" }> & { title: string } {
  if (!record(value) || !integer(value.id) || !integer(value.count) || typeof value.restored !== "boolean" ||
      typeof value.title !== "string" ||
      (value.state !== "complete" && value.state !== "warning") || !Array.isArray(value.reasons) ||
      !value.reasons.every(reason => warnings.includes(reason)) ||
      (value.state === "warning") !== (value.reasons.length > 0)) {
    throw new CaptureError("invalid-transfer");
  }
  return {
    state: value.state, count: value.count, id: value.id, restored: value.restored, reasons: value.reasons,
    title: value.title
  };
}

export function fromPopup(port: chrome.runtime.Port, channel: string) {
  return port.name === channel && port.sender?.id === chrome.runtime.id && !port.sender.tab &&
    port.sender.url === chrome.runtime.getURL("popup.html");
}

type Handler = (command: Command, progress: (count: number) => void) => unknown;

export function serve(port: chrome.runtime.Port, handle: Handler, dispose: () => void) {
  let closed = false;
  let busy = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dispose();
  };
  function post(message: unknown) {
    if (closed) return;
    try {
      port.postMessage(message);
    } catch {
      close();
      port.disconnect();
    }
  }
  port.onDisconnect.addListener(close);
  port.onMessage.addListener(async (request: unknown) => {
    if (closed) return;
    if (busy || !record(request) || !integer(request.seq) || !validCommand(request.command)) {
      close();
      port.disconnect();
      return;
    }
    const { seq, command } = request;
    busy = true;
    try {
      const value = await handle(command, count => post({ seq, progress: count }));
      post({ seq, value });
    } catch (error) {
      post({ seq, failure: error instanceof CaptureError ? error.reason : "capture-failed" });
    } finally {
      busy = false;
    }
  });
}

// 一度に一つの要求だけを受け付ける。応答が不明なときは要求を再送しない。
export function connect(port: chrome.runtime.Port, onDisconnect?: () => void) {
  let seq = 0;
  let closed = false;
  let pending: {
    resolve: (value: unknown) => void;
    reject: (error: CaptureError) => void;
    progress?: (count: number) => void;
    timer: number;
  } | undefined;

  function close() {
    if (closed) return;
    closed = true;
    if (pending) {
      window.clearTimeout(pending.timer);
      pending.reject(new CaptureError("unavailable"));
      pending = undefined;
    }
    port.disconnect();
  }
  port.onDisconnect.addListener(() => {
    if (closed) return;
    close();
    onDisconnect?.();
  });
  port.onMessage.addListener((response: unknown) => {
    if (!pending || !record(response) || response.seq !== seq) return close();
    if ("progress" in response) {
      if (!pending.progress || !integer(response.progress, 0)) return close();
      return pending.progress(response.progress);
    }
    const request = pending;
    pending = undefined;
    window.clearTimeout(request.timer);
    if ("failure" in response) {
      const reason = failures.find(failure => failure === response.failure);
      request.reject(new CaptureError(reason ?? "invalid-transfer"));
    } else {
      request.resolve(response.value);
    }
  });

  function request(command: Command, progress?: (count: number) => void) {
    return new Promise<unknown>((resolve, reject) => {
      if (closed) throw new CaptureError("unavailable");
      if (pending) throw new CaptureError("busy");
      const timeout = command.type === "capture"
        ? captureLimits.conversationMs + (command.includeAttachments ? captureLimits.filesMs : 0) + 5000
        : 10000;
      const timer = window.setTimeout(close, timeout);
      pending = { resolve, reject, progress, timer };
      try {
        port.postMessage({ seq: ++seq, command });
      } catch {
        close();
      }
    });
  }
  return { request, close };
}
