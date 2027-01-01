import { expect, it, vi } from "vitest";
import { chunkSize, receiveBody } from "../src/protocol/transfer";

const header = { id: 1, length: 2 };
const complete = { id: 1, offset: 0, nextOffset: 2, chunk: "本文", done: true };

it("分割位置が絵文字の途中でも復元し、最後に対象を再確認する", async () => {
  const text = "あ".repeat(chunkSize - 1) + "🔎最後";
  const readChunk = vi.fn((id, offset) => {
    const chunk = text.slice(offset, offset + chunkSize);
    const nextOffset = offset + chunk.length;
    return { id, offset, chunk, nextOffset, done: nextOffset === text.length };
  });
  const verify = vi.fn(async id => ({ id, partial: true }));
  const result = await receiveBody(3, { id: 3, length: text.length }, { readChunk, verify });
  expect(result).toEqual({ body: text, partial: true });
  expect(readChunk.mock.calls).toEqual([[3, 0], [3, chunkSize]]);
  expect(verify).toHaveBeenCalledExactlyOnceWith(3);
});

it.each([null, { id: 2, length: 2 }, { id: 1, length: 0 }, { id: 1, length: 1.5 }])(
  "不正な転送開始応答を拒否する %o", async bad => {
    const readChunk = vi.fn();
    await expect(receiveBody(1, bad, { readChunk, verify: vi.fn() })).rejects.toThrow("invalid-transfer");
    expect(readChunk).not.toHaveBeenCalled();
  }
);

it.each([{ id: 2 }, { offset: 1 }, { nextOffset: 3 }, { chunk: "" }, { chunk: "超過分", nextOffset: 3 }, { done: false }])(
  "途中の応答が不正なら出力に進まない %o", async change => {
    const verify = vi.fn();
    await expect(receiveBody(1, header, { readChunk: () => ({ ...complete, ...change }), verify }))
      .rejects.toThrow("invalid-transfer");
    expect(verify).not.toHaveBeenCalled();
  }
);

it.each([
  ["処理 ID が別", { id: 2, partial: false }],
  ["部分出力の指定が文字列", { id: 1, partial: "false" }],
  ["応答が配列", Object.assign([], { id: 1, partial: false })]
])("最後の照合で%sなら本文を渡さない", async (_, reply) => {
  await expect(receiveBody(1, header, { readChunk: () => complete, verify: () => reply }))
    .rejects.toThrow("invalid-transfer");
});
