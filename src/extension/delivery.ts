import { strToU8, zipSync } from "fflate";
import { CaptureError } from "../core/conversation";
import { conversationExport, filePaths, imagePath } from "../core/markdown";
import { clipboardChannel, connect } from "../protocol/port";
import { chunkSize } from "../protocol/transfer";
import type { Service } from "../core/conversation";

export type CopyOutcome = "copied" | "failed" | "unknown";

export async function copyBody(id: number, body: string, verify: () => Promise<void>): Promise<CopyOutcome> {
  try {
    await navigator.clipboard.writeText(body);
    return "copied";
  } catch {
    // ポップアップで明確に失敗したときだけワーカーを使う。
  }
  let worker: ReturnType<typeof connect> | undefined;
  let phase: "transfer" | "verify" | "write" = "transfer";
  try {
    worker = connect(chrome.runtime.connect({ name: clipboardChannel }));
    if (await worker.request({ type: "begin", id, length: body.length }) !== true) return "failed";
    for (let offset = 0; offset < body.length; offset += chunkSize) {
      const chunk = body.slice(offset, offset + chunkSize);
      const next = await worker.request({ type: "append", id, offset, chunk });
      if (next !== offset + chunk.length) return "failed";
    }
    phase = "verify";
    await verify();
    phase = "write";
    const result = await worker.request({ type: "write", id });
    return result === true ? "copied" : result === false ? "failed" : "unknown";
  } catch (error) {
    if (phase === "verify") throw error;
    return phase === "write" ? "unknown" : "failed";
  } finally {
    worker?.close();
  }
}

function decode(data: unknown) {
  if (typeof data !== "string") throw new CaptureError("invalid-transfer");
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new CaptureError("invalid-transfer");
  }
}

export function downloadPayload(body: string) {
  const data: unknown = JSON.parse(body);
  if (!data || typeof data !== "object" || !("markdown" in data) || typeof data.markdown !== "string" ||
      !data.markdown.startsWith("## Conversation\n") || !("images" in data) || !Array.isArray(data.images) ||
      !("files" in data) || !Array.isArray(data.files)) {
    throw new CaptureError("invalid-transfer");
  }
  const images = data.images.map((png: unknown) => {
    if (typeof png !== "string" || !png.startsWith("iVBORw0KGgo")) throw new CaptureError("invalid-transfer");
    return decode(png);
  });
  const files = data.files.map((file: unknown) => {
    if (!file || typeof file !== "object" || !("name" in file) || typeof file.name !== "string" ||
        !file.name || !("data" in file)) throw new CaptureError("invalid-transfer");
    return { name: file.name, bytes: decode(file.data) };
  });
  return { markdown: data.markdown, images, files };
}

// タブ名からサービス名を除き、OS で使えない文字を空白にする。日時は利用者の地域の時刻。
export function downloadName(title: string, service: Service, date: Date) {
  const name = title.replace(/(?![\u200c\u200d])\p{Cf}/gu, "").trim()
    .replace(new RegExp(`(?:^|\\s+[-|]\\s+)(?:Google )?${service}$`), "")
    .replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, " ").replace(/^[. ]+/, "");
  // UTF-8 で 255 バイトに収め、長い会話名でも末尾の日時と拡張子を残す。
  const short = [...name].slice(0, 50).join("").trim() || service.toLowerCase() + "-conversation";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return short + "_" + local.toISOString().slice(0, 19).replace("T", "_").replaceAll(":", "-");
}

export function prepareDownload(payload: ReturnType<typeof downloadPayload>, service: Service, source: string, title: string) {
  const { images, files } = payload;
  const date = new Date();
  const markdown = conversationExport(payload.markdown, service, source, date);
  const name = downloadName(title, service, date);
  if (!images.length && !files.length) {
    return { name: name + ".md", blob: new Blob([markdown], { type: "text/markdown;charset=utf-8" }) };
  }
  const entries: Record<string, Uint8Array> = { "conversation.md": strToU8(markdown) };
  images.forEach((image, index) => { entries[imagePath(index + 1)] = image; });
  const filePath = filePaths();
  for (const file of files) entries[filePath(file.name)] = file.bytes;
  const zip = zipSync(entries, { level: 0 });
  return { name: name + ".zip", blob: new Blob([zip], { type: "application/zip" }) };
}

export function startDownload({ name, blob }: ReturnType<typeof prepareDownload>) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  try {
    link.download = name;
    link.href = url;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
