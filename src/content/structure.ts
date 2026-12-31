import type { Reference } from "../core/conversation";

interface ContentRules {
  exclude?: (element: Element) => boolean;
  reference?: (element: Element) => Reference | undefined;
  visualText?: string;
  block?: (element: Element) => string | undefined;
}

function control(element: Element) {
  return element.matches("button, svg, nav, aside, form, input, textarea, select, " +
    "script, style, template, [role=button], [role=textbox], [role=toolbar], [contenteditable]:not([contenteditable=false])");
}

function hidden(element: Element, rules: ContentRules) {
  if (element.hasAttribute("hidden")) return true;
  if (element.matches("[aria-hidden=true]") && !(rules.visualText && element.matches(rules.visualText))) return true;
  const style = getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" ||
    style.contentVisibility === "hidden" || style.opacity === "0";
}

function fence(text: string, min: number) {
  let size = min;
  for (const match of text.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1);
  return "`".repeat(size);
}

export function codeBlock(text: string, language: string) {
  text = text.replace(/\n$/, "");
  if (!text) return "";
  const marker = fence(text, 3);
  return marker + language + "\n" + text + "\n" + marker;
}

// サービスが選んだ本文範囲だけを変換する。画面外へのスクロールは非表示と区別する。
export function readContent(root: Element, rules: ContentRules = {}) {
  const skip = (el: Element) => control(el) || hidden(el, rules) || rules.exclude?.(el);
  for (let parent = root.parentElement; parent; parent = parent.parentElement) {
    if (skip(parent)) return null;
  }
  const attachments: Reference[] = [];
  function children(el: Element, literal = false): string {
    let text = "";
    for (const child of el.childNodes) {
      const part = render(child, literal);
      // 直前がインラインのテキストでも、見出しや表の先頭行に混ぜない。
      if (!literal && part && child instanceof Element && child.matches("h1,h2,h3,h4,h5,h6,table") &&
          text.trimEnd() && !text.endsWith("\n\n")) text = text.trimEnd() + "\n\n";
      // ブロック間の HTML の字下げだけを除き、コード内とインライン間の空白を守る。
      text += !literal && child.nodeType === Node.TEXT_NODE && text.endsWith("\n\n") ? part.trimStart() : part;
    }
    return text;
  }

  function render(node: Node, literal: boolean): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      return literal ? text : text.replace(/\s+/g, " ");
    }
    if (!(node instanceof Element) || hidden(node, rules) || rules.exclude?.(node)) return "";
    const block = rules.block?.(node);
    if (block !== undefined) return block + "\n\n";
    // 成果物を開くボタンも、サービスが明示した表示情報だけは残す。
    const reference = rules.reference?.(node);
    if (reference) {
      attachments.push(reference);
      return "";
    }
    if (control(node)) return "";
    const label = node.getAttribute("aria-label")?.trim() || node.getAttribute("title")?.trim();
    if (node.localName === "img") {
      attachments.push({ kind: "image", name: label || "image", altText: node.getAttribute("alt")?.trim() });
      return "";
    }
    if (node.matches("a[download]")) {
      const name = label || children(node, true).trim() || node.getAttribute("download")?.trim();
      attachments.push({ kind: "file", name: name && name !== node.getAttribute("href") ? name : "file" });
      return "";
    }
    if (node.localName === "br") return "\n";
    if (literal) return children(node, true);
    switch (node.localName) {
      case "pre": {
        const code = node.querySelector(":scope > code");
        const language = code?.className.match(/(?:^|\s)language-([\w-]+)/)?.[1] ??
          code?.getAttribute("data-code-language")?.match(/^[\w-]+$/)?.[0] ?? "";
        const block = codeBlock(code ? render(code, true) : children(node, true), language);
        return block ? block + "\n\n" : "";
      }
      case "code": {
        const text = children(node, true);
        const marker = fence(text, 1);
        return text ? marker + text + marker : "";
      }
      case "a": {
        const before = attachments.length;
        const text = children(node).trim();
        const href = node.getAttribute("href")?.trim();
        if (!text || attachments.length !== before || !href) return text;
        const url = URL.parse(href, node.baseURI);
        if (!url || !["https:", "http:", "mailto:"].includes(url.protocol)) return text;
        return `[${text}](${href})`;
      }
      case "ol":
      case "ul": {
        const items = [...node.children].filter(item => item.localName === "li" && !skip(item));
        const start = Number(node.getAttribute("start") ?? 1);
        return items.map((item, index) => {
          const marker = node.localName === "ol" ? (start + index) + ". " : "- ";
          return marker + children(item).trim().replaceAll("\n", "\n" + " ".repeat(marker.length));
        }).join("\n") + "\n\n";
      }
      case "blockquote":
        return children(node).trim().split("\n").map(line => "> " + line).join("\n") + "\n\n";
      case "table": {
        const rows = [...node.querySelectorAll("tr")].filter(row => {
          if (row.closest("table") !== node) return false;
          for (let el: Element | null = row; el && el !== node; el = el.parentElement) {
            if (skip(el)) return false;
          }
          return true;
        }).map(row => [...row.cells].filter(cell => !skip(cell)).map(cell =>
          children(cell).trim().replace(/\s*\n+\s*/g, " ").replaceAll("|", "\\|")
        )).filter(row => row.length);
        if (!rows[0]) return "";
        rows.splice(1, 0, rows[0].map(() => "---"));
        return rows.map(row => "| " + row.join(" | ") + " |").join("\n") + "\n\n";
      }
      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6":
      case "div":
      case "p": {
        const text = children(node).trim();
        return text ? text + "\n\n" : "";
      }
      default:
        return children(node);
    }
  }

  const markdown = render(root, false).trim();
  return markdown || attachments.length ? { markdown, attachments } : null;
}
