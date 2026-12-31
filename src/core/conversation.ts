export type Service = "ChatGPT" | "Gemini" | "Claude";

// 会話の走査と生成ファイルの取得には別々の制限を設ける。ポップアップも同じ上限を使う。
export const captureLimits = { conversationMs: 60_000, filesMs: 120_000, perFileMs: 15_000 } as const;

export interface Target {
  service: Service;
  conversationId: string;
  branchId?: string;
  threadId?: string;
  generating: boolean;
}

export interface Reference {
  kind: "image" | "file" | "artifact";
  name: string;
  altText?: string;
  caption?: string;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  markdown: string;
  attachments?: readonly Reference[];
}

// id と position は会話全体で安定した値だけを指定する。画面内の行番号は使わない。
export interface ObservedTurn extends ConversationTurn {
  id?: string;
  position?: number;
}

export interface Observation<T extends ObservedTurn = ObservedTurn> {
  turns: readonly T[];
  total?: number;
  atStart?: boolean;
  atEnd?: boolean;
  loading?: boolean;
}

export const warnings = [
  "unknown-start", "unknown-end", "unknown-total", "inconsistent-total",
  "unknown-positions", "gap", "single-window", "stalled", "timeout", "missing-diagram", "missing-image", "missing-file"
] as const;
export type Warning = typeof warnings[number];

export const failures = [
  "empty", "unknown-target", "target-changed", "generating",
  "turn-conflict", "order-conflict", "cancelled", "busy", "capture-failed",
  "unavailable", "confirmation-required", "invalid-transfer"
] as const;
export type Failure = typeof failures[number];

export class CaptureError extends Error {
  constructor(readonly reason: Failure) {
    super(reason);
  }
}
