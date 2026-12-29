import type { ScanBlocks } from "../content/scan";
import { codeBlock } from "../content/structure";
import { CaptureError } from "../core/conversation";
import { visible } from "./page";

const preview = "[data-chatgpt-mermaid-preview]";
const source = "[data-code-block][data-language=mermaid]";
const text = "[data-code-block-source] code";
const options = "button[aria-haspopup=menu]:is([aria-label='図のオプション'], [aria-label='Diagram options'])";
const back = "button:is([aria-label='プレビュー'], [aria-label='Preview'])";

interface Diagram {
  marker: string;
  markdown?: string;
  preview?: Element;
  attempted?: boolean;
}

function record(diagram: Diagram, markdown: string) {
  if (diagram.markdown && diagram.markdown !== markdown) throw new CaptureError("turn-conflict");
  diagram.markdown = markdown;
}

async function until<T>(find: () => T | undefined, deadline: number, signal?: AbortSignal) {
  const end = Math.min(deadline, performance.now() + 500);
  while (!signal?.aborted) {
    const result = find();
    if (result || performance.now() >= end) return result;
    await new Promise(resolve => setTimeout(resolve, 16));
  }
}

// 表示した図のメニューだけを操作する。既にソース表示だった図には触れない。
async function readPreview(block: Element, button: HTMLElement, signal: AbortSignal, deadline: number) {
  const parent = block.parentElement!;
  const index = [...parent.children].indexOf(block);
  const url = location.href;
  const current = () => parent.isConnected && location.href === url ? parent.children[index] : undefined;
  const menu = () => {
    const id = button.getAttribute("aria-controls");
    const el = id && document.getElementById(id);
    return el && el.matches("[role=menu]") && el.getAttribute("aria-labelledby") === button.id ? el : undefined;
  };
  if (!button.id || button.matches(":disabled, [aria-expanded=true]") ||
      [...document.querySelectorAll("[role=menu]")].some(visible)) return;
  let selected = false;
  try {
    button.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, pointerType: "mouse", button: 0
    }));
    const item = await until(() => [...(menu()?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])]
      .find(el => /^(ソースコードを表示|Show source code)$/i.test(el.innerText.trim()) &&
        !el.matches("a, [aria-disabled=true], :disabled") && visible(el)), deadline, signal);
    if (!item || current() !== block || signal.aborted || performance.now() >= deadline) return;
    selected = true;
    item.click();
    return await until(() => {
      const el = current()?.querySelector(source + " " + text);
      if (el && visible(el) && el.textContent?.trim()) return codeBlock(el.textContent, "mermaid");
    }, deadline, signal);
  } finally {
    const open = current() === block && menu();
    if (open) open.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const toggle = selected && current()?.querySelector<HTMLElement>(source + " " + back);
    if (toggle) toggle.click();
    if (open || toggle) await until(() => !menu() && current()?.matches(preview), deadline);
  }
}

// 同じ回答が再描画されても、本文と図の順番を照合できるようにする。
// 原文はその回答の図ごとに照合し、取得できなかったときは部分出力を求める。
export function mermaidBlocks(): ScanBlocks {
  const messages = new Map<string | Element, Diagram[]>();
  const diagrams: Diagram[] = [];
  const pending = new Set<Diagram>();
  const prefix = crypto.randomUUID();
  return {
    forMessage(key) {
      let index = 0;
      return el => {
        // 仮想化された図は描画前だけコピー用の Markdown が付く。
        const copy = el.getAttribute("data-markdown-copy-text")?.trim();
        const raw = copy?.match(/^(`{3,})mermaid\r?\n([\s\S]+)\r?\n\1$/i)?.[2];
        const isPreview = el.matches(preview);
        if (!raw && !isPreview && !el.matches(source)) return;
        let list = messages.get(key);
        if (!list) messages.set(key, list = []);
        if (!list[index]) {
          const diagram = { marker: prefix + ":" + diagrams.length };
          diagrams.push(diagram);
          list.push(diagram);
        }
        const diagram = list[index++]!;
        const code = el.querySelector(text);
        const body = raw ?? (code && visible(code) ? code.textContent : undefined);
        if (body?.trim()) record(diagram, codeBlock(body, "mermaid"));
        else if (isPreview && !diagram.markdown && !diagram.attempted) {
          diagram.preview = el;
          pending.add(diagram);
        }
        return diagram.marker;
      };
    },
    async resolve(signal, deadline) {
      for (const diagram of pending) {
        pending.delete(diagram);
        if (signal.aborted || performance.now() >= deadline) return false;
        const el = diagram.preview;
        const button = el?.querySelector<HTMLElement>(options);
        delete diagram.preview;
        // 図自体は表示済みでも、操作ボタンはホバーするまで透明になる。
        if (diagram.markdown || !el?.isConnected || !visible(el) || !button ||
            button.closest("[aria-hidden=true], [hidden], [inert]") ||
            !button.checkVisibility({ visibilityProperty: true })) continue;
        diagram.attempted = true;
        const markdown = await readPreview(el, button, signal, deadline);
        if (markdown) record(diagram, markdown);
        return true;
      }
      return false;
    },
    finish(turns) {
      if (!diagrams.length) return;
      const marker = new RegExp(prefix + ":(\\d+)(\\n\\n)?", "g");
      let missing = false;
      for (const turn of turns) {
        turn.markdown = turn.markdown.replace(marker, (_, index: string, after = "", offset: number) => {
          const markdown = diagrams[Number(index)]?.markdown;
          if (!markdown) {
            missing = true;
            // 図だけの段落を除いたときに前後の空行を重ねない。
            return turn.markdown.slice(offset - 2, offset) === "\n\n" ? "" : after;
          }
          const before = offset && turn.markdown[offset - 1] !== "\n" ? "\n\n" : "";
          return before + markdown + after;
        }).trim();
      }
      return missing ? "missing-diagram" : undefined;
    }
  };
}
