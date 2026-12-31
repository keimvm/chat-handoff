import { TurnCollector } from "../core/collector";
import { scanAttachments } from "./attachments";
import { CaptureError } from "../core/conversation";
import type { ConversationTurn, Observation, ObservedTurn, Target, Warning } from "../core/conversation";

type Row = ObservedTurn & { element: Element };

// 表示状態が変わるブロックは走査中だけ保持し、発言の照合後に本文に戻す。
export interface ScanBlocks {
  forMessage(key: string | Element): (element: Element) => string | undefined;
  resolve(signal: AbortSignal, deadline: number): Promise<boolean>;
  finish(turns: ConversationTurn[]): Warning | undefined;
}

export interface ConversationPage {
  target(): Target | null;
  scrollRoot(): HTMLElement;
  observe(blocks?: ScanBlocks): Observation<Row>;
  blocks?(): ScanBlocks;
  beginScan?(): () => void;
  beforeScroll?(deltaY: number): void;
}

export interface ScanOptions {
  signal: AbortSignal;
  timeoutMs: number;
  maxStalls: number;
  topSettleMs?: number;
  includeAttachments?: boolean;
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

const loadingWaitMs = 200;
const settlePollMs = 250;
const restoreWaitMs = 1000;

function waitForUpdate(
  root: HTMLElement,
  mode: "scroll" | "loading" | "settle",
  timeout: number,
  signal?: AbortSignal
) {
  return new Promise<void>(resolve => {
    let frame: number | undefined;
    let observer: MutationObserver | undefined;
    const timer = setTimeout(done, Math.max(0, timeout));
    function done() {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      observer?.disconnect();
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
    if (mode !== "scroll") {
      if (typeof MutationObserver !== "undefined") {
        observer = new MutationObserver(() => {
          if (frame !== undefined) return;
          if (typeof requestAnimationFrame === "function") {
            frame = requestAnimationFrame(done);
          } else {
            done();
          }
        });
        observer.observe(root, {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ["aria-busy", "hidden", "aria-hidden"]
        });
      }
    } else if (typeof requestAnimationFrame === "function") {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(done); });
    }
  });
}

function firstTurnKey(turns: readonly Row[]) {
  const first = turns[0];
  if (!first) return undefined;
  if (first.id) return "id:" + first.id;
  if (first.position) return "pos:" + first.position;
  return undefined;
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
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxStalls) || maxStalls <= 0 ||
      (options.topSettleMs !== undefined && (!Number.isFinite(options.topSettleMs) || options.topSettleMs < 0))) {
    throw new CaptureError("capture-failed");
  }
  const topSettleMs = options.topSettleMs ?? Math.min(1200, Math.floor(timeoutMs / 4));
  const check = () => {
    if (signal.aborted) throw new CaptureError("cancelled");
    checkTarget(page, target);
  };
  check();
  const startedAt = performance.now();
  let deadline = startedAt + timeoutMs;
  const root = page.scrollRoot();
  function moveTo(top: number) {
    if (top !== root.scrollTop) page.beforeScroll?.(top - root.scrollTop);
    root.scrollTo({ top, behavior: "instant" });
  }
  const initialTop = root.scrollTop;
  const startedAtEnd = initialTop > 0 && initialTop + root.clientHeight >= root.scrollHeight - 1;
  const collector = new TurnCollector();
  const attachments = options.includeAttachments ? scanAttachments() : undefined;
  const blocks = page.blocks?.();
  let anchor: ReturnType<typeof readingPosition>;
  let moved = false;
  let restored = true;
  let descending = false;
  let previousTop = initialTop;
  let previousHeight = root.scrollHeight;
  let previousFromBottom = previousHeight - previousTop;
  let previousFirstKey: string | undefined;
  let topSince: number | undefined;
  let stalls = 0;
  let lastStallAt = startedAt;
  let stop: "stalled" | "timeout" | undefined;
  // サービスが先頭・末尾を示さない場合に、走査で確かめた到達。上端は追加読み込みが止まるまで待ったときに限る。
  const reached = { start: false, end: false };

  const endScan = page.beginScan?.();
  try {
    for (;;) {
      check();
      if (performance.now() >= deadline) {
        stop = "timeout";
        break;
      }
      const window = page.observe(blocks);
      check();
      if (!moved && !anchor && !window.loading) anchor = readingPosition(root, window.turns);
      const before = collector.count;
      collector.observe(window, attachments?.observe);
      if (collector.count !== before) onProgress?.(collector.count);
      check();
      // ファイル取得やメニュー操作中に回答が変わる可能性があるため、移動前にもう一度照合する。
      if (attachments && !window.loading && await attachments.resolve(signal)) {
        deadline = startedAt + timeoutMs + attachments.elapsedMs;
        continue;
      }
      if (blocks && !window.loading && await blocks.resolve(signal, deadline)) continue;
      const now = performance.now();
      if (now >= deadline) {
        stop = "timeout";
        break;
      }

      const top = root.scrollTop;
      const height = root.scrollHeight;
      const fromBottom = height - top;
      const firstKey = window.loading ? previousFirstKey : firstTurnKey(window.turns);
      const firstChanged = !window.loading && firstKey !== undefined && firstKey !== previousFirstKey;
      // 上方向では content-visibility 展開や先頭追加による scrollTop 押し戻しを進展として扱う。
      const movedInDirection = descending
        ? top > previousTop || fromBottom < previousFromBottom
        : top < previousTop || fromBottom > previousFromBottom || height > previousHeight;
      const progress = collector.count > before || movedInDirection || (!descending && firstChanged);

      const atTop = top <= 0;
      const scrollable = height > root.clientHeight + 1;
      const settlingTop = !descending && !window.loading && atTop && window.atStart === undefined &&
        topSettleMs > 0 && (moved || scrollable);

      if (progress) {
        stalls = 0;
        lastStallAt = now;
      } else if (!settlingTop && (!window.loading || now - lastStallAt >= loadingWaitMs - 20)) {
        stalls++;
        lastStallAt = now;
      }

      const grewAtTop = settlingTop && (height > previousHeight || collector.count > before || firstChanged);
      previousTop = top;
      previousHeight = height;
      previousFromBottom = fromBottom;
      if (!window.loading) previousFirstKey = firstKey;

      if (!window.loading) {
        if (!descending) {
          if (window.atStart || (atTop && window.atStart === undefined && !settlingTop)) {
            descending = true;
            topSince = undefined;
            reached.start = !scrollable;
          } else if (settlingTop) {
            if (topSince === undefined) {
              topSince = now;
            } else if (grewAtTop) {
              topSince = now;
              // overflow-anchor: none 等で scrollTop が 0 のまま先頭追加された場合、次の読み込み契機を再発火させる。
              if (scrollable) {
                moveTo(1);
                moveTo(0);
                moved = true;
              }
            } else if (now - topSince >= topSettleMs) {
              descending = true;
              topSince = undefined;
              stalls = 0;
              reached.start = true;
            }
          } else {
            topSince = undefined;
          }
        }
        if (descending && window.atEnd) break;
        if (descending && window.atEnd === undefined && top + root.clientHeight >= height - 1) {
          reached.end = true;
          break;
        }
      } else {
        topSince = undefined;
      }
      if (stalls >= maxStalls) {
        stop = "stalled";
        break;
      }

      let waitMode: "scroll" | "loading" | "settle" = "scroll";
      let waitBudget = deadline - now;
      if (window.loading) {
        waitMode = "loading";
        waitBudget = Math.min(waitBudget, loadingWaitMs);
      } else if (!descending && settlingTop && topSince !== undefined) {
        waitMode = "settle";
        waitBudget = Math.min(waitBudget, Math.max(16, Math.min(settlePollMs, topSince + topSettleMs - now)));
      } else {
        const step = Math.max(1, Math.floor(root.clientHeight * 0.75));
        const nextTop = descending ? top + step : Math.max(0, top - step);
        moveTo(nextTop);
        moved = true;
        waitBudget = Math.min(waitBudget, 100);
      }
      check();
      await waitForUpdate(root, waitMode, waitBudget, signal);
    }
  } finally {
    try {
      // 切断や生成開始でも復元する。別の会話にはスクロール操作を行わない。
      if (moved) {
        checkTarget(page, target, true);
        // 過去ログの追加後、末尾の発言は元の scrollTop にはない。
        moveTo(startedAtEnd ? root.scrollHeight : initialTop);
        await waitForUpdate(root, "scroll", 100);
        const original = anchor;
        const find = () => {
          checkTarget(page, target, true);
          return original && page.observe().turns.find(row =>
            original.id ? row.id === original.id : row.position === original.position
          );
        };
        // 仮想リストは位置を戻した後に元の発言を描画し直し、高さも補正するため、一定時間待って再補正する。
        const restoreDeadline = performance.now() + restoreWaitMs;
        let match = find();
        restored = false;
        while (original) {
          if (match) {
            const delta = offset(root, match.element) - original.offset;
            if (Math.abs(delta) < 1) {
              restored = true;
              break;
            }
            checkTarget(page, target, true);
            moveTo(root.scrollTop + delta);
          }
          if (performance.now() >= restoreDeadline) break;
          await waitForUpdate(root, match ? "scroll" : "settle", Math.min(settlePollMs, restoreDeadline - performance.now()));
          match = find();
        }
      }
    } finally {
      endScan?.();
    }
  }
  check();
  const result = collector.finish(stop, reached);
  const warning = blocks?.finish(result.turns);
  if (warning) {
    result.reasons.push(warning);
    result.turns = result.turns.filter(turn => turn.markdown || turn.attachments?.length);
    if (!result.turns.length) throw new CaptureError("empty");
  }
  if (result.turns.length !== collector.count) onProgress?.(result.turns.length);
  return { ...result, restored, attachments };
}
