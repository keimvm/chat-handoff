import { CaptureError } from "../core/conversation";
import { chromeElements, readMessage } from "./content";
import { generatedFile, generatedFiles } from "./chatgpt-files";
import { outermost, visible } from "./page";
import { mermaidBlocks } from "./mermaid";
import type { Provider } from "./page";

const author = "[data-message-author-role]";
const transcriptRow = "[data-conversation-transcript] > li[data-message-role]";
const files = "[data-testid=file-attachment], [data-testid=file-thumbnail], a[href^='sandbox:'], a[href*='/backend-api/files/']";
const user = "[data-content-search-unit-key$=':user'], [data-chatgpt-search-unit-key$=':user']";
const assistant = "[data-content-search-unit-key$=':assistant'], [data-chatgpt-search-unit-key$=':assistant']";
const exclude = chromeElements + ", [data-app-action-timeline-scroll][role=presentation], " +
  "[data-testid*=toolbar], [data-testid*=feedback], [data-testid*=composer], " +
  "[data-testid*=prompt-textarea], [data-testid*=model-switcher], [data-testid=canvas-panel], [data-testid=thinking], " +
  "a[data-testid=chatgpt-citation] img, [data-assistant-reasoning-summary], [data-message-content-controls], " +
  "[data-message-content-controls]:has([data-code-copy-state]) + div:has(+ pre > code[data-code-language])";

// 本文の手前に並ぶ新形式のカード。表示名とボタンのラベルが一致したものだけを採用する。
function fileCards(row: HTMLElement) {
  const bubble = row.querySelector("[data-user-message-bubble]");
  const unit = bubble?.closest("[data-content-search-unit-key]");
  const cards = unit?.previousElementSibling;
  if (!unit || !cards || !row.contains(cards)) return [];
  return outermost(cards, "button[aria-label][aria-busy=false]").filter(button => {
    const label = button.getAttribute("aria-label")?.trim();
    const caption = button.nextElementSibling;
    return label && caption && [...caption.querySelectorAll("span")].some(el =>
      visible(el) && el.innerText.trim() === label);
  });
}

function messageId(row: HTMLElement) {
  const ids = new Set(row.dataset.chatgptSearchMessageIds?.split(/[\s,]+/).filter(Boolean));
  return row.dataset.messageId || (row.matches(transcriptRow) && row.id) ||
    (ids.size === 1 ? ids.values().next().value : undefined);
}

function turnKey(row: HTMLElement) {
  const turn = row.closest<HTMLElement>("[data-turn-key], [data-turn-id]");
  const key = turn?.dataset.turnKey || turn?.dataset.turnId;
  if (!turn || !key?.startsWith("fallback-turn-")) return key;
  // 仮のキーは描画位置で変わる。質問が 1 件に決まるターンは、その質問の ID で識別する。
  const prompts = outermost(turn, user);
  return prompts.length === 1 ? messageId(prompts[0]!) : undefined;
}

// 停止したターンには ID のない途中経過が複数残る。ターン内の項目番号で区別する。
function unitKey(row: HTMLElement, role: string) {
  const key = turnKey(row);
  const unit = row.dataset.chatgptSearchUnitKey ?? row.dataset.contentSearchUnitKey;
  const index = unit?.match(/:(\d+):[^:]+$/)?.[1];
  return key && [key, index, role].filter(Boolean).join(":");
}

export const chatgpt: Provider = {
  region: "[data-chatgpt-conversation-selection-target], [data-app-action-timeline-scroll], [data-conversation-transcript]",
  rows: `[data-testid^=conversation-turn-], section[data-turn], ${user}, ${assistant}, ${author}, ${transcriptRow}`,
  stop: "[data-testid=stop-button], [aria-label='Stop generating'], [aria-label='Stop streaming'], [data-is-streaming=true]",
  exclude,
  // ダウンロードの進行中も会話本文は読み取れる。
  independentBusy: generatedFiles,
  blocks: mermaidBlocks,
  beforeScroll(root, deltaY) {
    // 公開版は scrollTo だけでは直前の位置に戻されるため、スクロール方向を先に伝える。
    if (root.matches("[data-conversation-transcript]")) {
      root.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
    }
  },
  loadingHistory(root, first, atTop) {
    // 公開版の初期 HTML には、まだクリックを受け付けないダウンロードボタンがある。
    if (root.matches('[data-octane-hydrate-when="load"] [data-conversation-transcript]')) return true;
    if (!atTop) return false;
    // 会話領域の先頭に出る履歴用のスピナーだけを見る。図や末尾にも status がある。
    for (const child of root.children) {
      if (child.contains(first)) break;
      const status = child.querySelector(":scope > [role=status]:has([data-loading-indicator])");
      if (status && visible(status) && child.getBoundingClientRect().height > 0) return true;
    }
    return false;
  },
  selectionId: root => root.dataset.chatgptConversationSelectionTarget,
  unsupported: root => !!root.closest("[data-gpt-id]:not([data-gpt-id=''], [data-gpt-id^='g-p-'])"),
  answers(root) {
    // 途中経過を挟むターンや停止したターンには回答が複数並ぶため、ターン単位で一組の ID として比べる。
    const turns = new Map<string, string>();
    for (const row of outermost(root, `${assistant}, [data-message-author-role=assistant]`)) {
      if (row.closest(exclude)) continue;
      const key = turnKey(row);
      const id = messageId(row);
      if (key && id) turns.set(key, turns.has(key) ? `${turns.get(key)} ${id}` : id);
    }
    return turns;
  },
  read(row, blocks) {
    const authors = row.matches(author) ? [row] : outermost(row, author).filter(el => !el.closest(exclude));
    if (new Set(authors.map(el => el.dataset.messageAuthorRole)).size > 1) throw new CaptureError("unknown-target");
    const messages = authors.length ? authors : [row];
    const role = authors[0]?.dataset.messageAuthorRole ?? row.dataset.turn ?? row.dataset.messageRole ??
      (row.matches(user) ? "user" : row.matches(assistant) ? "assistant" : undefined);
    if (role !== "user" && role !== "assistant") return null;
    const ids = messages.map(messageId);
    const id = (ids.every(Boolean) && ids.join(" ")) || messageId(row) || unitKey(row, role);
    const content = readMessage(row, {
      body: role === "user" ?
        "[data-user-message-bubble], [data-testid=collapsible-user-message-content], .rich-text-user-turn, .whitespace-pre-wrap" :
        "[data-markdown-text-style=assistant-message], [data-dil-response], [data-response-body], [data-assistant-markdown-root], .markdown",
      exclude,
      extraFiles: role === "user" ? fileCards(row) : undefined,
      block: role === "assistant" ? blocks?.forMessage(id ?? row) : undefined,
      file: role === "assistant" ? files + ", " + generatedFiles : files,
      generatedFile: role === "assistant" ? generatedFile : undefined,
      artifact: "[data-writing-block], [data-testid=canvas-card], [data-testid=canvas-open-button]"
    }, messages);
    if (!content) return null;
    return { ...content, role, id };
  }
};
