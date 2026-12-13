import { CaptureError } from "../core/conversation";

export const chunkSize = 16384;

interface Source {
  readChunk(id: number, offset: number): unknown;
  verify(id: number): unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function response(value: unknown, id: number) {
  if (!isRecord(value) || value.id !== id) {
    throw new CaptureError("invalid-transfer");
  }
  return value;
}

// オフセットと長さは送信側の String.slice と同じ UTF-16 コード単位。
export async function receiveBody(id: number, header: unknown, source: Source) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new CaptureError("invalid-transfer");
  const { length } = response(header, id);
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length <= 0) {
    throw new CaptureError("invalid-transfer");
  }

  const parts: string[] = [];
  let offset = 0;
  while (offset < length) {
    const part = response(await source.readChunk(id, offset), id);
    const { chunk } = part;
    if (part.offset !== offset || typeof chunk !== "string" || !chunk.length || chunk.length > chunkSize ||
        part.nextOffset !== offset + chunk.length || part.nextOffset > length || part.done !== (part.nextOffset === length)) {
      throw new CaptureError("invalid-transfer");
    }
    parts.push(chunk);
    offset = part.nextOffset;
  }
  const body = parts.join("");
  const { partial } = response(await source.verify(id), id);
  if (typeof partial !== "boolean") throw new CaptureError("invalid-transfer");
  return { body, partial };
}
