import { CaptureError } from "../core/conversation";
import { clipboardChannel, fromPopup, serve } from "../protocol/port";

chrome.runtime.onConnect.addListener(port => {
  if (!fromPopup(port, clipboardChannel)) return;
  let id: number | undefined;
  let length = 0;
  let offset = 0;
  let parts: string[] = [];
  let closed = false;

  serve(port, async command => {
    if (command.type === "begin" && !id && !closed) {
      if (!navigator.clipboard?.writeText) return false;
      id = command.id;
      length = command.length;
      return true;
    }
    if (!closed && command.type === "append" && command.id === id && command.offset === offset &&
        offset + command.chunk.length <= length) {
      parts.push(command.chunk);
      offset += command.chunk.length;
      return offset;
    }
    closed = true;
    const body = parts;
    parts = [];
    if (command.type !== "write" || command.id !== id || offset !== length || !body.length) {
      throw new CaptureError("invalid-transfer");
    }
    try {
      await navigator.clipboard.writeText(body.join(""));
      return true;
    } catch {
      return false;
    }
  }, () => { parts = []; });
});
