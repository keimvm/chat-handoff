import { expect, it, vi } from "vitest";
import { CaptureEngine } from "../src/engine";
import type { Target } from "../src/engine";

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
