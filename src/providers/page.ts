import type { ConversationPage, ScanBlocks } from "../content/scan";
import { CaptureError } from "../core/conversation";
import type { ObservedTurn, Target } from "../core/conversation";
import type { ConversationRoute } from "./routes";

export interface Provider {
  region: string;
  rows: string;
  stop: string;
  exclude: string;
  independentBusy?: string;
  selectionId?: (root: HTMLElement) => string | undefined;
  read(row: HTMLElement, blocks?: ScanBlocks): (ObservedTurn & { ordinal?: Element }) | null;
  blocks?(): ScanBlocks;
  beforeScroll?(root: HTMLElement, deltaY: number): void;
  loadingHistory?(root: HTMLElement, first: Element, atTop: boolean): boolean;
  unsupported?: (root: HTMLElement) => boolean;
  answers: (root: HTMLElement) => Iterable<[string, string]>;
}

const ignored = "[hidden], [inert], [aria-hidden=true], [aria-selected=false], [data-active=false], [data-state=inactive], " +
  "aside, nav, [role=dialog], [role=navigation], .sr-only, .cdk-visually-hidden";

export function visible(el: Element) {
  return !el.closest(ignored + ", form") && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
}

// 同じ発言を指す外枠と本文がともに一致する場合は外枠だけを採用する。
export function outermost(root: Element, selector: string) {
  return [...root.querySelectorAll<HTMLElement>(selector)].filter(el => {
    const parent = el.parentElement?.closest(selector);
    return (!parent || !root.contains(parent) || parent === root) && visible(el);
  });
}

function region(provider: Provider, route: ConversationRoute) {
  const scopes = [...document.querySelectorAll<HTMLElement>(provider.region)]
    .filter(el => visible(el) && !el.closest(provider.exclude));
  const candidates = scopes.length ? scopes.filter(el => !scopes.some(other => other !== el && el.contains(other))) :
    [...document.querySelectorAll<HTMLElement>("main, [role=main]")].filter(visible);
  const selected = candidates.filter(el => el.closest("[aria-selected=true], [data-active=true]") ||
    el.dataset.conversationId === route.id || el.dataset.threadId === route.id ||
    provider.selectionId?.(el) === route.id);
  const choices = selected.length ? selected : candidates;
  const root = choices[0];
  if (!root || choices.length !== 1 || provider.unsupported?.(root)) throw new CaptureError("unknown-target");
  const bound = root.closest<HTMLElement>("[data-conversation-id]")?.dataset.conversationId;
  const selection = provider.selectionId?.(root);
  if ((bound && bound !== route.id) || (selection && selection !== route.id)) throw new CaptureError("target-changed");
  return root;
}

function generating(provider: Provider, root: HTMLElement) {
  for (const el of document.querySelectorAll(provider.stop)) {
    if (el.closest(ignored) || el.closest(provider.exclude)) continue;
    const owner = el.closest(provider.region);
    if (owner && owner !== root && !owner.contains(root)) continue;
    if (el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return true;
  }
  return false;
}

function scroller(first: Element) {
  for (let el = first.parentElement; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)) return el;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : document.documentElement;
}

export function conversationPage(route: ConversationRoute, provider: Provider): ConversationPage {
  const initialUrl = location.href;
  const root = region(provider, route);
  const rows = () => outermost(root, provider.rows).filter(el => !el.closest(provider.exclude));
  const answers = new Map<string, string>();
  function target(): Target {
    if (location.href !== initialUrl || !root.isConnected || region(provider, route) !== root) {
      throw new CaptureError("target-changed");
    }
    // スクロールで行が消えることは許容し、同じ質問や発言位置の回答 ID が変わった場合は中止する。
    for (const [key, id] of provider.answers(root)) {
      if (answers.has(key) && answers.get(key) !== id) throw new CaptureError("target-changed");
      answers.set(key, id);
    }
    return {
      service: route.service, conversationId: route.id,
      branchId: root.closest<HTMLElement>("[data-branch-id]")?.dataset.branchId,
      threadId: root.closest<HTMLElement>("[data-thread-id]")?.dataset.threadId,
      generating: generating(provider, root)
    };
  }
  if (target().generating) throw new CaptureError("generating");
  if (!rows().length) throw new CaptureError("empty");

  let scroll: HTMLElement;
  type CachedTurn = { value: (ObservedTurn & { ordinal?: Element }) | null };
  let readCache: WeakMap<HTMLElement, CachedTurn> | undefined;
  let seenRows: WeakSet<HTMLElement> | undefined;
  let cacheObserver: MutationObserver | undefined;

  function invalidate(records: MutationRecord[]) {
    if (!readCache || !records.length) return;
    for (const record of records) {
      let node: Node | null = record.target;
      let hit = false;
      while (node && node !== root) {
        if (node instanceof HTMLElement && seenRows?.has(node)) {
          readCache.delete(node);
          hit = true;
        }
        node = node.parentNode;
      }
      if (!hit && record.type === "attributes") {
        readCache = new WeakMap();
        seenRows = new WeakSet();
        return;
      }
    }
  }

  return {
    target,
    blocks: provider.blocks,
    beforeScroll: deltaY => provider.beforeScroll?.(root, deltaY),
    beginScan() {
      cacheObserver?.disconnect();
      readCache = new WeakMap();
      seenRows = new WeakSet();
      const observer = new MutationObserver(invalidate);
      observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true });
      cacheObserver = observer;
      return () => {
        if (cacheObserver === observer) cacheObserver = undefined;
        observer.disconnect();
        readCache = undefined;
        seenRows = undefined;
      };
    },
    scrollRoot() {
      const first = rows()[0];
      if (!first) throw new CaptureError("empty");
      scroll = scroller(first);
      return scroll;
    },
    observe(blocks) {
      if (!scroll.isConnected) throw new CaptureError("target-changed");
      if (cacheObserver) invalidate(cacheObserver.takeRecords());
      const turns: (ObservedTurn & { element: Element })[] = [];
      const sizes = new Set<number>();
      for (const element of rows()) {
        let cached = readCache?.get(element);
        if (!cached) {
          cached = { value: provider.read(element, blocks) };
          if (readCache) {
            readCache.set(element, cached);
            seenRows?.add(element);
          }
        }
        const turn = cached.value;
        if (!turn) continue;
        // 連番は発言単位の属性だけを使う。再利用される行番号や質問・回答ペアの番号は数えない。
        const { ordinal = element, ...content } = turn;
        const position = Number(ordinal.getAttribute("aria-posinset")) || undefined;
        if (ordinal.hasAttribute("aria-setsize")) sizes.add(Number(ordinal.getAttribute("aria-setsize")));
        turns.push({ ...content, position, element });
      }
      const total = sizes.size > 1 ? NaN : sizes.values().next().value;
      return {
        turns, total,
        atStart: scroll.scrollTop <= 0 && turns[0]?.position === 1 || undefined,
        atEnd: scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 1 &&
          total !== undefined && turns.at(-1)?.position === total || undefined,
        loading: root.getAttribute("aria-busy") === "true" || scroll.getAttribute("aria-busy") === "true" ||
          (!!turns[0] && !!provider.loadingHistory?.(root, turns[0].element, scroll.scrollTop <= 0)) ||
          [...root.querySelectorAll("[aria-busy=true]")].some(el => visible(el) && !el.closest(provider.exclude) &&
            (!provider.independentBusy || !el.closest(provider.independentBusy)))
      };
    }
  };
}
