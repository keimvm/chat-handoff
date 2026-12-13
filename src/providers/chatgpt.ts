import { CaptureError } from "../core/conversation";
import { chromeElements, readMessage } from "./content";
import { outermost } from "./page";
import type { Provider } from "./page";

const author = "[data-message-author-role]";
const user = "[data-content-search-unit-key$=':user'], [data-chatgpt-search-unit-key$=':user']";
const assistant = "[data-content-search-unit-key$=':assistant'], [data-chatgpt-search-unit-key$=':assistant']";
const exclude = chromeElements + ", [data-app-action-timeline-scroll][role=presentation], " +
  "[data-testid*=toolbar], [data-testid*=feedback], [data-testid*=composer], " +
  "[data-testid*=prompt-textarea], [data-testid*=model-switcher], [data-testid=canvas-panel], [data-testid=thinking]";

function messageId(row: HTMLElement) {
  const ids = new Set(row.dataset.chatgptSearchMessageIds?.split(/[\s,]+/).filter(Boolean));
  return row.dataset.messageId || (ids.size === 1 ? ids.values().next().value : undefined);
}

function turnKey(row: HTMLElement) {
  const turn = row.closest<HTMLElement>("[data-turn-key], [data-turn-id]");
  const key = turn?.dataset.turnKey || turn?.dataset.turnId;
  return key && !key.startsWith("fallback-turn-") ? key : undefined;
}

export const chatgpt: Provider = {
  region: "[data-chatgpt-conversation-selection-target], [data-app-action-timeline-scroll]",
  rows: `[data-testid^=conversation-turn-], section[data-turn], ${user}, ${assistant}, ${author}`,
  stop: "[data-testid=stop-button], [aria-label='Stop generating'], [aria-label='Stop streaming'], [data-is-streaming=true]",
  exclude,
  selectionId: root => root.dataset.chatgptConversationSelectionTarget,
  unsupported: root => !!root.closest("[data-gpt-id]:not([data-gpt-id=''], [data-gpt-id^='g-p-'])"),
  *answers(root) {
    for (const row of outermost(root, `${assistant}, [data-message-author-role=assistant]`)) {
      if (row.closest(exclude)) continue;
      const key = turnKey(row);
      const id = messageId(row);
      if (key && id) yield [key, id];
    }
  },
  read(row) {
    const authors = row.matches(author) ? [row] : outermost(row, author).filter(el => !el.closest(exclude));
    if (authors.length > 1) throw new CaptureError("unknown-target");
    const message = authors[0] ?? row;
    const role = message.dataset.messageAuthorRole ?? row.dataset.turn ??
      (row.matches(user) ? "user" : row.matches(assistant) ? "assistant" : undefined);
    if (role !== "user" && role !== "assistant") return null;
    const content = readMessage(row, {
      body: role === "user" ?
        "[data-user-message-bubble], [data-testid=collapsible-user-message-content], .rich-text-user-turn, .whitespace-pre-wrap" :
        "[data-markdown-text-style=assistant-message], [data-dil-response], [data-response-body], .markdown",
      exclude,
      file: "[data-testid=file-attachment], [data-testid=file-thumbnail], a[href^='sandbox:'], a[href*='/backend-api/files/']",
      artifact: "[data-writing-block], [data-testid=canvas-card], [data-testid=canvas-open-button]"
    }, message);
    if (!content) return null;
    const key = turnKey(row);
    const id = messageId(message) || messageId(row) || (key ? `${key}:${role}` : undefined);
    return { ...content, role, id };
  }
};
