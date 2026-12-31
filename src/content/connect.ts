import { CaptureError, captureLimits } from "../core/conversation";
import { fromPopup, serve, tabChannel } from "../protocol/port";
import { chatgpt } from "../providers/chatgpt";
import { gemini } from "../providers/gemini";
import { claude } from "../providers/claude";
import { conversationPage } from "../providers/page";
import { conversationRoute } from "../providers/routes";
import { CaptureEngine } from "./capture";

const providers = { ChatGPT: chatgpt, Gemini: gemini, Claude: claude };

// 隔離環境は同じ文書への再注入でも残る。接続ごとに取得結果だけを作り直す。
const scope: typeof globalThis & { handoffListening?: boolean } = globalThis;
if (!scope.handoffListening) {
  scope.handoffListening = true;
  let previous: AbortController | undefined;
  let finishing: Promise<unknown> = Promise.resolve();

  chrome.runtime.onConnect.addListener(port => {
    if (!fromPopup(port, tabChannel)) return;
    previous?.abort();
    const controller = previous = new AbortController();
    const { signal } = controller;
    let engine: CaptureEngine | undefined;

    serve(port, async (command, progress) => {
      if (command.type === "check") {
        await finishing;
        if (signal.aborted || engine) throw new CaptureError("unavailable");
        const route = conversationRoute(location.href);
        if (!route || route.source !== command.source) throw new CaptureError("target-changed");
        engine = new CaptureEngine(conversationPage(route, providers[route.service]));
        return route.service;
      }
      if (!engine || signal.aborted) throw new CaptureError("unavailable");
      switch (command.type) {
        case "capture": {
          const scan = engine.capture({
            signal, onProgress: progress, maxStalls: 25, timeoutMs: captureLimits.conversationMs,
            includeAttachments: command.includeAttachments
          });
          finishing = scan;
          const result = await scan;
          if (result.state === "abort") throw new CaptureError(result.reason);
          // 対象の照合直後に読む。タブ API の名前は、無題のページで URL になることがある。
          return { ...result, title: document.title };
        }
        case "prepare": return engine.prepare(command.id, command.partial ? "accept-partial" : undefined);
        case "read": return engine.readChunk(command.id, command.offset);
        case "verify": return engine.verify(command.id);
        case "clear": engine.clear(command.id); return true;
        default: throw new CaptureError("invalid-transfer");
      }
    }, () => {
      controller.abort();
      engine = undefined;
      if (previous === controller) previous = undefined;
    });
  });
}
