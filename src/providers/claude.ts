import { CaptureError } from "../core/conversation";
import { chromeElements, readMessage } from "./content";
import { outermost, visible } from "./page";
import type { Provider } from "./page";

const user = "[data-testid=user-message]";
const assistant = "[data-testid=assistant-message], " +
  ":is([data-is-streaming], [data-test-render-count], [data-testid=transcript-row]) .font-claude-response";
const exclude = chromeElements + ", [data-testid=thinking-block], [data-testid=tool-use], " +
  "[data-testid=artifact-panel], [data-testid=project-knowledge], [data-testid=project-files]";

export const claude: Provider = {
  // 会話と並んで別のパネルが開いていても、発言を含まないスクロール領域は候補にしない。
  region: "[role=feed], [data-autoscroll-container], " +
    ":is([data-testid=pane-scroller], [data-thread-id]):has([data-testid=transcript-row], [data-testid=user-message], [data-testid=assistant-message])",
  rows: `[data-testid=transcript-row], [data-test-render-count]:has(> ${user}), ${user}, ${assistant}`,
  stop: "[data-testid=stop-button], [aria-label='Stop response'], [aria-label='Stop generating'], " +
    "[data-is-streaming=true], [data-perf-row-streaming=true]",
  exclude,
  *answers(root) {
    for (const message of outermost(root, assistant)) {
      if (message.closest(exclude)) continue;
      const position = message.closest("[aria-posinset]")?.getAttribute("aria-posinset");
      const id = message.dataset.messageId || message.closest<HTMLElement>("[data-turn-key]")?.dataset.turnKey;
      if (position && id) yield [position, id];
    }
  },
  read(row) {
    const messages = row.matches(`${user}, ${assistant}`) ? [row] :
      outermost(row, `${user}, ${assistant}`).filter(el => !el.closest(exclude));
    if (messages.length > 1) throw new CaptureError("unknown-target");
    const message = messages[0];
    if (!message) return null;
    const role = message.matches(user) ? "user" : "assistant";
    const content = readMessage(row, {
      body: role === "user" ? user : ".standard-markdown, .prose, .font-claude-response-body, .font-claude-response",
      exclude, file: "[data-testid=file-thumbnail], [data-testid=file-attachment]",
      artifact: "[data-testid=artifact-block], [data-testid=artifact-card], [data-testid=artifact-button]"
    }, [message]);
    if (!content) return null;
    const key = message.closest<HTMLElement>("[data-turn-key]")?.dataset.turnKey;
    const id = message.dataset.messageId || row.dataset.messageId || key;
    const ordinal = row.hasAttribute("aria-posinset") ? row :
      [...row.querySelectorAll("[role=article][aria-posinset]")].find(visible);
    return { ...content, role, id, ordinal };
  }
};
