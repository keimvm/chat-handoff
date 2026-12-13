import { conversationExport } from "../core/markdown";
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

export function startDownload(body: string, service: Service, source: string) {
  const date = new Date();
  const markdown = conversationExport(body, service, source, date);
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  try {
    link.download = service.toLowerCase() + "-conversation-" + date.toISOString().replace(/[:.]/g, "-") + ".md";
    link.href = url;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
