import { describe, expect, it } from "vitest";
import { TurnCollector } from "../src/core/collector";
import type { Observation, ObservedTurn } from "../src/core/conversation";

function row(n: number): ObservedTurn {
  return { id: "id-" + n, position: n, markdown: n % 2 ? "同じ質問" : "回答" + n, role: n % 2 ? "user" : "assistant" };
}
function idOnly(n: number): ObservedTurn {
  return { ...row(n), position: undefined };
}
function collect(...windows: Observation[]) {
  const collector = new TurnCollector();
  for (const window of windows) collector.observe(window);
  return collector.finish();
}

describe("Conversation Turn の照合", () => {
  it("中央、先頭、末尾の順に観測しても同文の再送を残し、重複だけを除く", () => {
    const result = collect(
      { turns: [row(2), row(3)], total: 4 },
      { turns: [row(1), row(2)], total: 4, atStart: true },
      { turns: [row(3), row(4)], total: 4, atEnd: true }
    );
    expect(result.reasons).toEqual([]);
    expect(result.turns).toEqual([
      { role: "user", markdown: "同じ質問" }, { role: "assistant", markdown: "回答2" },
      { role: "user", markdown: "同じ質問" }, { role: "assistant", markdown: "回答4" }
    ]);
  });

  it("通し番号があれば離れた画面間も順序を決められる", () => {
    const result = collect(
      { turns: [{ ...row(2), id: undefined }], total: 2, atEnd: true },
      { turns: [{ ...row(1), id: undefined }], total: 2, atStart: true }
    );
    expect(result.reasons).toEqual([]);
    expect(result.turns.map(t => t.markdown)).toEqual(["同じ質問", "回答2"]);
  });

  it("安定した ID だけでも、先頭・末尾に到達し前後の重なりで一列につながれば全件扱いにする", () => {
    const result = collect(
      { turns: [idOnly(3), idOnly(4)], atEnd: true },
      { turns: [idOnly(1), idOnly(2)], atStart: true },
      { turns: [idOnly(2), idOnly(3)] }
    );
    expect(result.turns.map(t => t.markdown)).toEqual(["同じ質問", "回答2", "同じ質問", "回答4"]);
    expect(result.reasons).toEqual([]);
  });

  it("走査で確かめた先頭・末尾への到達も全件判定に使う", () => {
    const windows = [{ turns: [idOnly(3), idOnly(4)] }, { turns: [idOnly(2), idOnly(3)] }, { turns: [idOnly(1), idOnly(2)] }];
    const reached = new TurnCollector();
    for (const window of windows) reached.observe(window);
    expect(reached.finish(undefined, { start: true, end: true }).reasons).toEqual([]);
    const unreached = new TurnCollector();
    for (const window of windows) unreached.observe(window);
    expect(unreached.finish(undefined, { start: false, end: true }).reasons)
      .toEqual(["unknown-start", "unknown-total", "unknown-positions"]);
  });

  it("順序の決められない発言列は最も多く同時に観測できた範囲に限る", () => {
    for (const initial of [[idOnly(4)], [idOnly(1), idOnly(4)], [{ ...idOnly(1), id: undefined }]]) {
      const result = collect({ turns: initial }, { turns: [idOnly(1), idOnly(2), idOnly(3)] });
      expect(result.turns.map(t => t.markdown)).toEqual(["同じ質問", "回答2", "同じ質問"]);
      expect(result.reasons).toContain("single-window");
    }
  });

  it.each([
    { role: "assistant" as const }, { markdown: "変化" }, { id: "別の ID" }, { position: 2 },
    { attachments: [{ kind: "file" as const, name: "変更" }] }
  ])("同じ発言の内容・識別子の矛盾で中止する %o", change => {
    expect(() => collect({ turns: [row(1)] }, { turns: [{ ...row(1), ...change }] })).toThrow("turn-conflict");
  });

  it("逆順、循環、観測内の識別子重複は部分出力も許さない", () => {
    expect(() => collect({ turns: [row(2), row(1)] })).toThrow("order-conflict");
    expect(() => collect({ turns: [idOnly(1), idOnly(2)] }, { turns: [idOnly(2), idOnly(1)] }))
      .toThrow("order-conflict");
    expect(() => collect({ turns: [row(1), row(1)] })).toThrow("order-conflict");
  });
});

describe("全件判定", () => {
  const full = { atStart: true, atEnd: true, total: 3, turns: [row(1), row(2), row(3)] };

  it.each([
    [{ ...full, atStart: undefined }, "unknown-start"],
    [{ ...full, atEnd: false }, "unknown-end"],
    [{ ...full, total: undefined, atStart: undefined }, "unknown-total"],
    [{ ...full, total: 2 }, "inconsistent-total"],
    [{ ...full, total: -1 }, "inconsistent-total"],
    [{ ...full, total: 4 }, "gap"],
    [{ ...full, turns: [row(1), row(3)] }, "gap"],
    [{ ...full, atEnd: undefined, turns: [idOnly(1), idOnly(2), idOnly(3)] }, "unknown-positions"]
  ] as const)("証拠が欠けた場合は警告する %o", (window, reason) => {
    expect(collect(window).reasons).toContain(reason);
  });

  it("途中だけ総数が異なる場合も警告する", () => {
    expect(collect(full, { turns: [row(1)], total: 1 }, full).reasons).toContain("inconsistent-total");
  });

  it("読み込み中の仮表示は照合から除く。0 件なら中止する", () => {
    const loading = { ...full, turns: [{ ...row(1), markdown: "仮" }], loading: true };
    expect(collect(loading, full).reasons).toEqual([]);
    expect(() => collect(loading, { turns: [] })).toThrow("empty");
    expect(() => collect({ turns: [{ ...row(1), markdown: " " }] })).toThrow("empty");
  });

  it("全番号がそろっても制限に達して終了したら警告する", () => {
    const collector = new TurnCollector();
    collector.observe(full);
    expect(collector.finish("timeout").reasons).toEqual(["timeout"]);
  });
});
