import { CaptureError } from "../core/conversation";
import type { Failure, Reference, Target, Warning } from "../core/conversation";
import { conversationCopy } from "../core/markdown";
import { chunkSize } from "../protocol/transfer";
import { checkTarget, scan } from "./scan";
import type { ConversationPage, ScanOptions } from "./scan";

export type CaptureResult =
  | { state: "abort"; reason: Failure; count: 0 }
  | { state: "complete" | "warning"; id: number; count: number; reasons: Warning[]; restored: boolean };

interface Pending {
  id: number;
  body?: string;
  partial: boolean;
  offset?: number;
  detach: () => void;
}

function failure(error: unknown): CaptureError {
  return error instanceof CaptureError ? error : new CaptureError("capture-failed");
}

// 文書内で一つの取得を管理する。ポップアップには判定と順次読み出した分だけを渡す。
export class CaptureEngine {
  private readonly target: Target | null;
  private running = false;
  private nextId = 1;
  private pending?: Pending;

  constructor(private readonly page: ConversationPage) {
    try {
      const target = page.target();
      this.target = target && { ...target };
    } catch (error) {
      throw failure(error);
    }
  }

  async capture(options: ScanOptions): Promise<CaptureResult> {
    if (this.running) return { state: "abort", reason: "busy", count: 0 };
    this.running = true;
    this.clear();
    try {
      if (!this.target) throw new CaptureError("unknown-target");
      const { turns, reasons, restored, attachments } = await scan(this.page, this.target, options);
      if (options.signal.aborted) throw new CaptureError("cancelled");
      checkTarget(this.page, this.target);
      const id = this.nextId++;
      // 走査順ではなく、最終的に出力する発言と添付の順番で採番する。
      const images: string[] = [];
      const files: { name: string; data: string }[] = [];
      const numbers = new Map<Reference, number>();
      if (attachments) {
        for (const turn of turns) {
          for (const item of turn.attachments ?? []) {
            const data = attachments.captured.get(item);
            if (item.kind === "image") {
              if (data) numbers.set(item, images.push(data));
              else if (!reasons.includes("missing-image")) reasons.push("missing-image");
            } else if (attachments.isGenerated(item)) {
              if (data !== undefined) numbers.set(item, files.push({ name: item.name, data }));
              else if (!reasons.includes("missing-file")) reasons.push("missing-file");
            }
          }
        }
      }
      const markdown = conversationCopy(turns, numbers);
      const partial = reasons.length > 0;
      const discard = () => this.clear(id);
      this.pending = {
        id, partial, body: attachments ? JSON.stringify({ markdown, images, files }) : markdown,
        detach: () => options.signal.removeEventListener("abort", discard)
      };
      options.signal.addEventListener("abort", discard, { once: true });
      return { state: partial ? "warning" : "complete", id, count: turns.length, reasons, restored };
    } catch (error) {
      return { state: "abort", reason: failure(error).reason, count: 0 };
    } finally {
      this.running = false;
    }
  }

  prepare(id: number, choice?: "accept-partial") {
    const pending = this.current(id);
    if (pending.partial && choice !== "accept-partial") throw new CaptureError("confirmation-required");
    if (pending.offset !== undefined || !pending.body) throw new CaptureError("invalid-transfer");
    pending.offset = 0;
    return { id, length: pending.body.length };
  }

  readChunk(id: number, offset: number) {
    const pending = this.current(id);
    if (!pending.body || pending.offset === undefined || pending.offset !== offset) {
      throw new CaptureError("invalid-transfer");
    }
    const chunk = pending.body.slice(offset, offset + chunkSize);
    pending.offset += chunk.length;
    const done = pending.offset === pending.body.length;
    if (done) delete pending.body;
    return { id, offset, chunk, nextOffset: pending.offset, done };
  }

  verify(id: number) {
    const pending = this.current(id);
    if (pending.body !== undefined) throw new CaptureError("invalid-transfer");
    return { id, partial: pending.partial };
  }

  clear(id?: number) {
    if (id !== undefined && id !== this.pending?.id) return;
    this.pending?.detach();
    this.pending = undefined;
  }

  private current(id: number) {
    if (!this.pending || this.pending.id !== id || !this.target) throw new CaptureError("unavailable");
    try {
      checkTarget(this.page, this.target);
      return this.pending;
    } catch (error) {
      this.clear();
      throw failure(error);
    }
  }
}
