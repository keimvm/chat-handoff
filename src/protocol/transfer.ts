import { CaptureError } from "../core/conversation";

export const chunkSize = 16384;

interface Source {
  readChunk(id: number, offset: number): unknown;
  verify(id: number): unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isInteger(value: unknown, min = 1): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

export function transferResponse(value: unknown, id: number) {
  if (!isRecord(value) || value.id !== id) {
    throw new CaptureError("invalid-transfer");
  }
  return value;
}

// オフセットと長さは送信側の String.slice と同じ UTF-16 コード単位。
export async function receiveBody(id: number, header: unknown, source: Source) {
  if (!isInteger(id)) throw new CaptureError("invalid-transfer");
  const { length } = transferResponse(header, id);
  if (!isInteger(length)) throw new CaptureError("invalid-transfer");

  const parts: string[] = [];
  let offset = 0;
  while (offset < length) {
    const part = transferResponse(await source.readChunk(id, offset), id);
    const { chunk } = part;
    if (part.offset !== offset || typeof chunk !== "string" || !chunk.length || chunk.length > chunkSize ||
        part.nextOffset !== offset + chunk.length || part.nextOffset > length || part.done !== (part.nextOffset === length)) {
      throw new CaptureError("invalid-transfer");
    }
    parts.push(chunk);
    offset = part.nextOffset;
  }
  const body = parts.join("");
  const { partial } = transferResponse(await source.verify(id), id);
  if (typeof partial !== "boolean") throw new CaptureError("invalid-transfer");
  return { body, partial };
}
