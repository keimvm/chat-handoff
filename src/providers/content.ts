import { readContent } from "../content/structure";
import { imageReference } from "../content/attachments";
import type { Reference } from "../core/conversation";
import { outermost, visible } from "./page";

export const chromeElements = ".sr-only, .cdk-visually-hidden, [aria-selected=false], [data-active=false], [data-state=inactive], " +
  "[inert], [role=dialog], [data-testid=message-actions], [data-testid=user-message-actions], " +
  "[data-testid*=avatar], [data-test-id*=avatar], .avatar";

interface Content {
  body: string;
  visualText?: string;
  exclude: string;
  file: string;
  generatedFile?: (element: Element, hasImage: boolean) => Reference | undefined;
  extraFiles?: HTMLElement[];
  block?: (element: Element) => string | undefined;
  artifact: string;
}

// 名前や説明にリンク先を流用しない。成果物は見出しだけを読み、別画面の本文には入らない。
export function label(value?: string | null) {
  const text = value?.trim();
  return text && !/(?:https?:\/\/|blob:|data:|sandbox:)/i.test(text) ? text : undefined;
}

function visibleText(element: Element): string {
  return [...element.childNodes].map(node => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (!(node instanceof Element) || !visible(node) || node.matches("pre, code, svg, script, style")) return "";
    return visibleText(node);
  }).join("");
}

function field(element: Element, selector: string) {
  const found = [...element.querySelectorAll(selector)].find(visible);
  return found && label(visibleText(found));
}

export function readMessage(scope: HTMLElement, rules: Content, messages = [scope]) {
  const cards = rules.file + ", " + rules.artifact;
  const imageButton = ":is(button, [role=button]):has(img)";
  const generated = "[data-testid*=generated-image], [data-testid*=image-gen]";
  function contentImage(el: HTMLImageElement) {
    if (!visible(el) || el.matches("[role=presentation], [role=none]") ||
        el.closest(rules.exclude + ", [data-testid*=citation], [data-testid*=favicon], .emoji, .icon, [role=toolbar]")) {
      return false;
    }
    if (el.closest(generated)) return true;
    // ファイル種別やリンク先を示す小さいアイコンは、代替テキストがあっても添付画像にしない。
    const card = el.closest(rules.file + ", a[download]");
    if (el.width && el.height && el.width <= 32 && el.height <= 32) {
      const name = card?.getAttribute("download") || card?.getAttribute("aria-label") || card?.getAttribute("title");
      return !!name && /\.(?:jpe?g|png|gif|webp|avif|svg|bmp|ico)$/i.test(name);
    }
    if (card) return true;
    return !!label(el.alt || el.title || el.getAttribute("aria-label")) ||
      (el.width > 32 && el.height > 32 && !el.closest("a"));
  }

  function reference(el: Element): Reference | undefined {
    if (el instanceof HTMLImageElement) {
      const name = label(el.getAttribute("title")) || label(el.getAttribute("aria-label"));
      return imageReference(el, { name: name || "image", altText: label(el.alt) });
    }
    const artifact = el.matches(rules.artifact);
    if (!artifact && !el.matches(rules.file + ", a[download]")) {
      // 画像の拡大ボタンの中にだけプレビューがある場合も、ボタンの文言は本文にしない。
      if (!el.matches(imageButton)) return;
      const preview = [...el.querySelectorAll("img")].find(img => contentImage(img) &&
        (img.closest(generated) || (img.width > 32 && img.height > 32)));
      return preview && reference(preview);
    }
    const image = artifact ? undefined : [...el.querySelectorAll("img")].find(contentImage);
    const generatedFile = !artifact && rules.generatedFile?.(el, !!image);
    if (generatedFile) return generatedFile;
    const title = field(el, "[data-testid=writing-block-header-surface], [data-testid=artifact-title], " +
      "[data-testid=file-name], .file-name, .filename, .artifact-title, h3, h4") ||
      label(el.getAttribute("title")) || label(el.getAttribute("aria-label"));
    const caption = field(el, "figcaption, [data-testid=artifact-description], .artifact-description, .file-description");
    if (artifact) return { kind: "artifact", name: title || "Artifact", caption };
    const altText = label(image?.getAttribute("alt"));
    const text = visibleText(el).trim();
    const name = title || (text !== el.getAttribute("href") && label(text)) || label(el.getAttribute("download")) || altText;
    // 空のプレビュー枠だけを無視する。URL しかないカードの子要素を通常リンクとして読ませない。
    if (!name && !image && !caption && !text && !el.childElementCount && !el.matches("a, button, [role=button]")) return;
    if (image) return imageReference(image, { name: name || "image", altText, caption });
    return { kind: "file", name: name || "file", caption };
  }

  const exclude = (el: Element) => el.matches(rules.exclude) || (el instanceof HTMLImageElement && !contentImage(el));
  const bodies = messages.flatMap(message => {
    const found = outermost(message, rules.body).filter(el => !el.closest(cards + ", " + rules.exclude));
    return found.length ? found : [message];
  });
  // 本文の外にある添付カードも同じ発言に残す。本文内の添付は readContent が一度だけ変換する。
  const parts = bodies.map(body => readContent(body, { exclude, reference, visualText: rules.visualText, block: rules.block }));
  const markdown = parts.map(part => part?.markdown).filter(Boolean).join("\n\n");
  const attachments = parts.flatMap(part => part?.attachments ?? []);
  for (const card of rules.extraFiles ?? []) {
    if (card.closest(cards + ", " + rules.exclude)) continue;
    const name = label(card.getAttribute("aria-label"));
    const image = [...card.querySelectorAll("img")].find(contentImage);
    if (name) attachments.push(image ? imageReference(image, { name, altText: label(image.alt) }) : { kind: "file", name });
  }
  if (!bodies.includes(scope)) {
    for (const card of outermost(scope, cards + ", a[download], img, " + imageButton)) {
      if (card.closest(rules.exclude) || bodies.some(body => body.contains(card)) ||
          rules.extraFiles?.some(file => file.contains(card))) continue;
      const extra = readContent(card, { exclude, reference });
      if (extra) attachments.push(...extra.attachments);
    }
  }
  return markdown || attachments.length ? { markdown, attachments } : null;
}
