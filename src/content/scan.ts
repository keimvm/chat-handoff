import { TurnCollector } from "../core/collector";
import { CaptureError } from "../core/conversation";
import type { Observation, ObservedTurn, Target } from "../core/conversation";

type Row = ObservedTurn & { element: Element };

export interface ConversationPage {
  target(): Target | null;
  scrollRoot(): HTMLElement;
  observe(): Observation<Row>;
}

export interface ScanOptions {
  signal: AbortSignal;
  timeoutMs: number;
  maxStalls: number;
  onProgress?: (count: number) => void;
}

export function checkTarget(page: ConversationPage, expected: Target, restoring = false) {
  const current = page.target();
  if (!current?.conversationId.trim()) throw new CaptureError("unknown-target");
  if (current.service !== expected.service || current.conversationId !== expected.conversationId ||
      current.branchId !== expected.branchId || current.threadId !== expected.threadId) {
    throw new CaptureError("target-changed");
  }
  if (!restoring && current.generating) throw new CaptureError("generating");
}

function waitForUpdate(root: HTMLElement, loading: boolean, timeout: number, signal?: AbortSignal) {
  return new Promise<void>(resolve => {
    let frame: number | undefined;
    let observer: MutationObserver | undefined;
    const timer = setTimeout(done, Math.min(timeout, 100));
    function done() {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer?.disconnect();
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
    if (loading) {
      observer = new MutationObserver(done);
      observer.observe(root, { attributes: true, childList: true, subtree: true, characterData: true });
    } else {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(done); });
    }
  });
}

function offset(root: HTMLElement, element: Element) {
  const top = root === root.ownerDocument.scrollingElement ? 0 : root.getBoundingClientRect().top + root.clientTop;
  return element.getBoundingClientRect().top - top;
}

function readingPosition(root: HTMLElement, rows: readonly Row[]) {
  const row = rows.find(({ element }) => {
    const top = offset(root, element);
    return top < root.clientHeight && top + element.getBoundingClientRect().height > 0;
  });
  if (!row || (!row.id && !row.position)) return;
  return { id: row.id, position: row.position, offset: offset(root, row.element) };
}

export async function scan(page: ConversationPage, target: Target, options: ScanOptions) {
  const { signal, timeoutMs, maxStalls, onProgress } = options;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxStalls) || maxStalls <= 0) {
    throw new CaptureError("capture-failed");
  }
  const check = () => {
    if (signal.aborted) throw new CaptureError("cancelled");
    checkTarget(page, target);
  };
  check();
  const deadline = performance.now() + timeoutMs;
  const root = page.scrollRoot();
  const initialTop = root.scrollTop;
  const collector = new TurnCollector();
  let anchor: ReturnType<typeof readingPosition>;
  let moved = false;
  let restored = true;
  let descending = false;
  let previousTop = initialTop;
  let stalls = 0;
  let stop: "stalled" | "timeout" | undefined;

  try {
    for (;;) {
      check();
      if (performance.now() >= deadline) {
        stop = "timeout";
        break;
      }
      const window = page.observe();
      check();
      if (!moved && !anchor && !window.loading) anchor = readingPosition(root, window.turns);
      const before = collector.count;
      collector.observe(window);
      if (collector.count !== before) onProgress?.(collector.count);
      check();
      if (performance.now() >= deadline) {
        stop = "timeout";
        break;
      }

      const top = root.scrollTop;
      const progress = collector.count > before || (descending ? top > previousTop : top < previousTop);
      stalls = progress ? 0 : stalls + 1;
      previousTop = top;
      if (!window.loading) {
        if (window.atStart || (top <= 0 && window.atStart === undefined)) descending = true;
        if (descending && (window.atEnd ||
            (window.atEnd === undefined && top + root.clientHeight >= root.scrollHeight - 1))) break;
      }
      if (stalls >= maxStalls) {
        stop = "stalled";
        break;
      }
      if (!window.loading) {
        const step = Math.max(1, Math.floor(root.clientHeight * 0.75));
        root.scrollTo({ top: top + (descending ? step : -step), behavior: "instant" });
        moved = true;
      }
      check();
      await waitForUpdate(root, !!window.loading, deadline - performance.now(), signal);
    }
  } finally {
    // 切断や生成開始でも復元する。別の会話にはスクロール操作を行わない。
    if (moved) {
      checkTarget(page, target, true);
      root.scrollTo({ top: initialTop, behavior: "instant" });
      await waitForUpdate(root, false, 100);
      checkTarget(page, target, true);
      const original = anchor;
      const match = original && page.observe().turns.find(row =>
        original.id ? row.id === original.id : row.position === original.position
      );
      restored = !!match;
      if (match) {
        const top = root.scrollTop + offset(root, match.element) - original.offset;
        checkTarget(page, target, true);
        root.scrollTo({ top, behavior: "instant" });
        restored = Math.abs(root.scrollTop - top) < 1;
      }
    }
  }
  check();
  const result = collector.finish(stop);
  if (result.turns.length !== collector.count) onProgress?.(result.turns.length);
  return { ...result, restored };
}
