import { CaptureError } from "../core/conversation";
import { chromeElements, readMessage } from "./content";
import { outermost, visible } from "./page";
import type { Provider } from "./page";

const exclude = chromeElements + ", thinking-overlay, model-thoughts, sources-list, response-footer, " +
  ".response-footer, message-actions, source-panel, [data-test-id=notebook-sources], immersive-panel";

function pairId(row: Element) {
  const id = row.closest(".conversation-container")?.id;
  return id && /^[a-f\d]{16}$/i.test(id) ? id : undefined;
}

function presented(row: HTMLElement) {
  const selected = outermost(row, ".presented-response-container");
  if (selected.length > 1) throw new CaptureError("unknown-target");
  if (selected[0]) return selected[0];
  if (row.querySelector(".presented-response-container")) return null;
  const candidates = outermost(row, "response-container, .response-container");
  if (candidates.length > 1) throw new CaptureError("unknown-target");
  return candidates[0] ?? row;
}

function responseId(scope: HTMLElement) {
  return scope.dataset.messageId ||
    [...scope.querySelectorAll("message-content[id^=message-content-id-r_]")].find(visible)?.id;
}

export const gemini: Provider = {
  region: "infinite-scroller.chat-history, #chat-history, [data-test-id=chat-history-container]",
  rows: "user-query, model-response",
  stop: "[data-test-id=stop-response-button], [aria-label='Stop response'], [aria-label='回答を停止'], " +
    "model-response[aria-busy=true], model-response[data-is-streaming=true]",
  exclude,
  unsupported: root => !!root.closest("[data-gem-id]:not([data-gem-id=''])") ||
    [...(root.closest("main") ?? root).querySelectorAll("[data-test-id=gem-name], [data-test-id=gem-header]")].some(visible),
  *answers(root) {
    for (const row of outermost(root, "model-response")) {
      if (row.closest(exclude)) continue;
      const key = pairId(row);
      const scope = presented(row);
      const id = scope && (responseId(scope) || row.dataset.messageId);
      if (key && id) yield [key, id];
    }
  },
  read(row) {
    const role = row.matches("user-query") ? "user" : "assistant";
    const scope = role === "assistant" ? presented(row) : row;
    if (!scope) return null;
    const content = readMessage(scope, {
      body: role === "user" ? ".query-text" : "message-content, .model-response-text, .markdown-main-panel",
      // 読み上げ用に同じ質問を別に置く場合、表示中の本文にも aria-hidden が付く。
      visualText: role === "user" ? ".query-text:has(.cdk-visually-hidden) > p.query-text-line" : undefined,
      exclude, file: ".file-preview-container:not(:has(file-preview, [data-test-id=file-preview])), file-preview, [data-test-id=file-preview]",
      artifact: "immersive-entry-chip, [data-test-id=canvas-card], [data-test-id=immersive-document-chip]"
    });
    if (!content) return null;
    // 同一の枠に質問と回答が入る。user-query-content-N の N は再描画時に振り直される。
    const pair = pairId(row);
    const id = responseId(scope) || row.dataset.messageId || (pair ? `${pair}:${role}` : undefined);
    return { ...content, role, id };
  }
};
