import { afterEach, expect, it, vi } from "vitest";
import { CaptureEngine } from "../src/engine";
import type { Target } from "../src/engine";
import { generatedFileReference } from "../src/content/attachments";

afterEach(() => { vi.unstubAllGlobals(); });

const selected: Target = { service: "Claude", conversationId: "one", threadId: "a", generating: false };
const options = { maxStalls: 3, timeoutMs: 1000, signal: new AbortController().signal };

it("対象不明の場合はスクロールも発言の取得も行わない", async () => {
  const page = { target: () => null, scrollRoot: vi.fn(), observe: vi.fn() };
  const result = await new CaptureEngine(page).capture(options);
  expect(result).toEqual({ state: "abort", count: 0, reason: "unknown-target" });
  expect(page.scrollRoot).not.toHaveBeenCalled();
  expect(page.observe).not.toHaveBeenCalled();
});

it.each(["service", "conversationId", "branchId", "threadId"] as const)(
  "操作開始までに %s が変わったら取得を始めない", async key => {
    const target = { ...selected };
    const page = { target: () => target, scrollRoot: vi.fn(), observe: vi.fn() };
    const engine = new CaptureEngine(page);
    target[key] = "Gemini";
    expect(await engine.capture(options)).toEqual({ state: "abort", count: 0, reason: "target-changed" });
    expect(page.scrollRoot).not.toHaveBeenCalled();
  }
);

it("サービスの例外に含まれる発言・URL・添付名を失敗結果に出さない", async () => {
  const fail = (): never => { throw new Error("非公開の発言 https://example.org/secret 資料.pdf"); };
  const page = { target: () => selected, scrollRoot: fail, observe: fail };
  const result = await new CaptureEngine(page).capture(options);
  expect(result).toEqual({ state: "abort", count: 0, reason: "capture-failed" });
  expect(() => new CaptureEngine({ ...page, target: fail })).toThrow(/^capture-failed$/);
});

function fakeRow(id: string, role: "user" | "assistant", markdown: string, top: number) {
  return {
    id, role, markdown,
    element: { getBoundingClientRect: () => ({ top, height: 60 }) } as unknown as Element
  };
}

function fakeRoot(scrollHeight: number, clientHeight: number, scrollTop: number, onScroll?: (top: number) => void) {
  const root = {
    scrollTop, scrollHeight, clientHeight, clientTop: 0,
    ownerDocument: { scrollingElement: null as unknown },
    getBoundingClientRect: () => ({ top: 0, height: clientHeight }),
    scrollTo({ top = 0 }: ScrollToOptions) {
      root.scrollTop = Math.max(0, Math.min(Math.max(0, root.scrollHeight - root.clientHeight), top));
      onScroll?.(root.scrollTop);
    }
  };
  root.ownerDocument.scrollingElement = root;
  return root;
}

it.each([[15, 15], [30, 24]])("添付 %i 件の待ち時間が本文の走査時間を奪わず、添付だけを上限で打ち切る", async (count, attempts) => {
  let now = 0;
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(now), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  const read = vi.fn(async () => { now += 5000; return undefined; });
  const root = fakeRoot(300, 200, 0);
  const first = { ...fakeRow("a", "assistant", "先頭", 0),
    attachments: Array.from({ length: count }, (_, i) => generatedFileReference(i + ".txt", { read })) };
  const middle = fakeRow("b", "user", "続き", 100);
  const last = fakeRow("c", "assistant", "最後の発言", 200);
  const engine = new CaptureEngine({
    target: () => selected,
    scrollRoot: () => root as unknown as HTMLElement,
    observe: () => root.scrollTop === 0 ? { turns: [first, middle], atStart: true } : { turns: [middle, last], atEnd: true }
  });
  const result = await engine.capture({ ...options, timeoutMs: 60000, includeAttachments: true });
  expect(result).toMatchObject({ state: "warning", count: 3, reasons: ["missing-file"], restored: true });
  expect(read).toHaveBeenCalledTimes(attempts);
  if (result.state === "warning") {
    engine.prepare(result.id, "accept-partial");
    expect(JSON.parse(engine.readChunk(result.id, 0).chunk).markdown).toContain("最後の発言");
  }
});

it("上方向スクロール中に高さ展開で scrollTop が押し戻されても最上部まで到達する", async () => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  const turns = Array.from({ length: 12 }, (_, i) =>
    fakeRow("t-" + i, i % 2 ? "assistant" : "user", "発言 " + i, i * 100));
  let expansions = 6;
  let reachedTop = false;
  let cleaned = false;
  const root = fakeRoot(3000, 600, 2400, top => {
    // 1 ステップ (450px) より大きく上が展開して scrollTop が押し戻される状況を模擬する。
    if (expansions > 0 && top > 0) {
      expansions--;
      root.scrollHeight += 700;
      root.scrollTop = top + 700;
    }
    if (root.scrollTop === 0) reachedTop = true;
  });
  const page = {
    target: () => ({ ...selected, service: "ChatGPT" as const }),
    scrollRoot: () => root as unknown as HTMLElement,
    beginScan: () => () => { cleaned = true; },
    observe: () => ({ turns })
  };
  const result = await new CaptureEngine(page).capture({
    signal: new AbortController().signal, timeoutMs: 3000, maxStalls: 3, topSettleMs: 30
  });
  expect(reachedTop).toBe(true);
  expect(cleaned).toBe(true);
  expect(result.state).toBe("complete");
  if (result.state === "complete") {
    expect(result.count).toBe(12);
    expect(result.reasons).toEqual([]);
  }
});

it("aria-busy なしで上端到達後に過去発言が複数回遅延追加されても最上部まで読み込む", async () => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  let start = 4;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  const makeTurns = () => Array.from({ length: 8 - start }, (_, i) => {
    const index = start + i;
    return fakeRow("turn-" + index, index % 2 ? "assistant" : "user", "発言 " + index, i * 150);
  });
  const root = fakeRoot(1200, 600, 600, top => {
    if (top !== 0 || start === 0 || pendingTimer) return;
    const anchored = start === 4;
    pendingTimer = setTimeout(() => {
      pendingTimer = undefined;
      start -= 2;
      root.scrollHeight += 600;
      if (anchored) root.scrollTop = 600;
    }, 35);
  });
  const page = {
    target: () => ({ ...selected, service: "ChatGPT" as const }),
    scrollRoot: () => root as unknown as HTMLElement,
    observe: () => ({ turns: makeTurns() })
  };
  const engine = new CaptureEngine(page);
  const result = await engine.capture({
    signal: new AbortController().signal, timeoutMs: 4000, maxStalls: 5, topSettleMs: 120
  });
  expect(start).toBe(0);
  expect(result.state).toBe("complete");
  if (result.state === "complete") {
    expect(result.count).toBe(8);
    expect(result.reasons).toEqual([]);
    const header = engine.prepare(result.id);
    const chunk = engine.readChunk(result.id, 0);
    expect(chunk.done).toBe(true);
    expect(chunk.chunk.length).toBe(header.length);
    expect(chunk.chunk).toContain("発言 0");
    expect(chunk.chunk).toContain("発言 7");
  }
});

it("仮想リストが位置を戻した後に元の発言を遅れて描画し直しても閲覧位置を復元する", async () => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  const initialTop = 1400;
  let mountedAt: number | undefined;
  const root = fakeRoot(2000, 600, initialTop, top => {
    // 元の位置へ戻ったときだけ、少し遅れて元の発言を描画し直す。
    mountedAt = top === initialTop ? performance.now() + 60 : undefined;
  });
  const anchorRow = () => ({
    id: "anchor", role: "assistant" as const, markdown: "読んでいた発言",
    element: { getBoundingClientRect: () => ({ top: 1500 - root.scrollTop, height: 400 }) } as unknown as Element
  });
  const page = {
    target: () => ({ ...selected, service: "ChatGPT" as const }),
    scrollRoot: () => root as unknown as HTMLElement,
    observe: () => {
      const nearStart = root.scrollTop === initialTop && (mountedAt === undefined || performance.now() >= mountedAt);
      const first = fakeRow("first", "user", "最初の発言", -200);
      return { turns: nearStart ? [first, anchorRow()] : [first] };
    }
  };
  const result = await new CaptureEngine(page).capture({
    signal: new AbortController().signal, timeoutMs: 2000, maxStalls: 3, topSettleMs: 30
  });
  expect(result.state).toBe("complete");
  if (result.state === "complete") expect(result.restored).toBe(true);
  expect(root.scrollTop).toBe(initialTop);
});
