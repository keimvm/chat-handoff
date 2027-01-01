import { CaptureError } from "./conversation";
import type { ConversationTurn, Observation, ObservedTurn, Reference, Warning } from "./conversation";

interface Entry {
  turn: ConversationTurn;
  id?: string;
  position?: number;
  following: Set<Entry>;
}

function positive(value?: number): value is number {
  return value !== undefined && Number.isSafeInteger(value) && value > 0;
}

// DOM 要素、内部 ID、添付 URL を出力用の発言に持ち込まない。
function copyTurn({ role, markdown, attachments }: ObservedTurn): ConversationTurn {
  const turn: ConversationTurn = { role, markdown: markdown.trim() };
  if (attachments?.length) {
    turn.attachments = attachments.map(({ kind, name, altText, caption }) => ({ kind, name, altText, caption }));
  }
  if (!turn.markdown && !turn.attachments) throw new CaptureError("empty");
  return turn;
}

export class TurnCollector {
  private readonly entries = new Set<Entry>();
  private readonly byId = new Map<string, Entry>();
  private readonly byPosition = new Map<number, Entry>();
  private largest: ConversationTurn[] = [];
  private unidentified = false;
  private total?: number;
  private inconsistent = false;
  private start = false;
  private end = false;

  get count() {
    return this.unidentified ? this.largest.length : this.entries.size;
  }

  observe(window: Observation, onAttachment?: (saved: Reference, observed: Reference, identified: boolean) => void) {
    if (window.loading || !window.turns.length) return;
    this.start ||= window.atStart === true;
    this.end ||= window.atEnd === true;
    if (window.total !== undefined) {
      if (!positive(window.total) || (this.total !== undefined && this.total !== window.total)) {
        this.inconsistent = true;
      } else {
        this.total = window.total;
      }
    }

    const snapshot: ConversationTurn[] = [];
    let previous: Entry | undefined;
    for (const row of window.turns) {
      const turn = copyTurn(row);
      const id = row.id?.trim() || undefined;
      const position = positive(row.position) ? row.position : undefined;
      const identified = id ? this.byId.get(id) : undefined;
      const located = position ? this.byPosition.get(position) : undefined;
      const entry: Entry = identified ?? located ?? { turn, following: new Set() };
      if ((identified && located && identified !== located) ||
          (entry.id && id && entry.id !== id) ||
          (entry.position && position && entry.position !== position) ||
          entry.turn.role !== turn.role || entry.turn.markdown !== turn.markdown ||
          JSON.stringify(entry.turn.attachments) !== JSON.stringify(turn.attachments)) {
        throw new CaptureError("turn-conflict");
      }
      // 同じ発言の再描画時も、確定した順番で添付を対応付ける。
      snapshot.push(entry.turn);
      if (onAttachment) entry.turn.attachments?.forEach((item, index) => {
        onAttachment(item, row.attachments![index]!, !!id || !!position);
      });
      if (!id && !position) {
        this.unidentified = true;
        continue;
      }
      if (id) {
        entry.id = id;
        this.byId.set(id, entry);
      }
      if (position) {
        entry.position = position;
        this.byPosition.set(position, entry);
      }
      this.entries.add(entry);
      previous?.following.add(entry);
      previous = entry;
    }
    if (snapshot.length > this.largest.length) this.largest = snapshot;
  }

  finish(stop?: "stalled" | "timeout", reached?: { start: boolean; end: boolean }) {
    if (!this.count) throw new CaptureError("empty");
    const positions = [...this.byPosition.keys()].sort((a, b) => a - b);
    // 各観測の前後関係に、離れた画面間でも比較できる通し番号の順序を加える。
    let previous: Entry | undefined;
    for (const position of positions) {
      const entry = this.byPosition.get(position)!;
      previous?.following.add(entry);
      previous = entry;
    }
    const ordered = orderEntries(this.entries);
    const start = this.start || !!reached?.start;
    const end = this.end || !!reached?.end;
    // 通し番号がない場合、順序が一通りに決まるのは隣り合う発言がすべて同じ画面で並んで観測されたときに限る。
    // 先頭・末尾にも到達していれば、総数や通し番号がなくても途中の連続性を確認できたとみなす。
    const linked = !!ordered && !this.unidentified && start && end;

    const reasons: Warning[] = [];
    if (stop) reasons.push(stop);
    if (!start) reasons.push("unknown-start");
    if (!end) reasons.push("unknown-end");
    const highest = positions.at(-1) ?? 0;
    if (this.inconsistent || (this.total && Math.max(this.count, highest) > this.total)) {
      reasons.push("inconsistent-total");
    } else if (!this.total && !linked) {
      reasons.push("unknown-total");
    }
    if (positions.length !== this.count && !linked) reasons.push("unknown-positions");
    if (positions.some((position, index) => position !== index + 1) ||
        (this.total && this.count < this.total)) reasons.push("gap");
    if (!ordered || this.unidentified) reasons.push("single-window");
    return { turns: ordered && !this.unidentified ? ordered : this.largest, reasons };
  }
}

// 順序が複数成立する場合は画面間を推測でつながない。循環は発言順の矛盾として中止する。
function orderEntries(entries: Set<Entry>): ConversationTurn[] | undefined {
  const incoming = new Map<Entry, number>();
  for (const entry of entries) {
    for (const next of entry.following) incoming.set(next, (incoming.get(next) ?? 0) + 1);
  }
  const ready = [...entries].filter(entry => !incoming.has(entry));
  const ordered: ConversationTurn[] = [];
  let ambiguous = false;
  while (ready.length) {
    if (ready.length > 1) ambiguous = true;
    const entry = ready.pop()!;
    ordered.push(entry.turn);
    for (const next of entry.following) {
      const remaining = incoming.get(next)! - 1;
      incoming.set(next, remaining);
      if (!remaining) ready.push(next);
    }
  }
  if (ordered.length !== entries.size) throw new CaptureError("order-conflict");
  return ambiguous ? undefined : ordered;
}
