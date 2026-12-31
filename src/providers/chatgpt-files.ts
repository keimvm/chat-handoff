import { generatedFileReference } from "../content/attachments";
import { label } from "./content";
import { visible } from "./page";

// 添付の有無は、言語やダウンロードボタンの状態とは独立して判定する。
const card = '[class~="group/resource-card"]:has(> button)';
const inline = "button[data-generated-file-download]";
export const generatedFiles = card + ", " + inline;
const downloadButton = 'button:is([aria-label="ファイルをダウンロード"], [aria-label="Download file" i])';

function downloadName(label: string) {
  return (label.match(/^Download (.+)$/i)?.[1] ?? label.match(/^(.+?)\s*をダウンロード$/)?.[1])?.trim();
}

function signedFile(href: string) {
  const match = /^https:\/\/([a-z\d-]+)\.oaiusercontent\.com\/files\/([a-f\d-]+)\/raw(\?[^#]+)$/i.exec(href);
  return match && new URLSearchParams(match[3]).get("sig") ? match : undefined;
}

// ChatGPT のダウンロード操作が返した Blob、またはファイル配信用の署名付き URL だけを読む。
async function readFile(href: string, signal: AbortSignal, limit: number) {
  if (signal.aborted) return;
  const prefix = "blob:" + location.origin + "/";
  try {
    let response: Response;
    if (href.startsWith(prefix)) {
      const id = href.slice(prefix.length);
      if (!/^[a-f\d-]+$/i.test(id)) return;
      response = await fetch(`blob:${location.origin}/${id}`, { signal });
    } else {
      const signed = signedFile(href);
      if (!signed) return;
      const [, region, id, query] = signed;
      response = await fetch(`https://${region}.oaiusercontent.com/files/${id}/raw${query}`, {
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal
      });
    }
    if (!response.body || response.status !== 200 || Number(response.headers.get("content-length")) > limit) {
      await response.body?.cancel();
      return;
    }
    // Content-Length がない場合や、展開後のサイズが大きい場合も上限を守る。
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(chunks);
      limit -= value.byteLength;
      if (limit < 0) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
  } catch (error) {
    // 期限切れ・読み取り制限は取得不能として保存前に警告する。
    if (!(error instanceof TypeError || error instanceof DOMException)) throw error;
  }
}

// カードのリンクは body 直下に作られ、発行元の ID がない。同じ文書内では中断後も
// 応答が残っている間は次のカードを実行しない。本文内の専用リンクは要素自体で区別できる。
let pendingCard: AbortSignal | undefined;

async function requestFile(primary: HTMLButtonElement, action: HTMLButtonElement, name: string, signal: AbortSignal, limit: number) {
  const url = location.href;
  const isInline = primary.matches(inline);
  const link = isInline ? primary.previousElementSibling : null;
  if (isInline && !link?.matches("a[hidden]")) return;
  if (!link && pendingCard) {
    const wait = AbortSignal.any([pendingCard, signal, AbortSignal.timeout(1000)]);
    if (!wait.aborted) await new Promise<void>(done => wait.addEventListener("abort", () => done(), { once: true }));
    if (pendingCard || url !== location.href) return;
  }
  const buttons = primary === action ? [primary] : [primary, action];
  const busy = () => buttons.some(button => button.getAttribute("aria-busy") === "true");
  if (signal.aborted || !primary.isConnected || !action.isConnected || action.matches(":disabled, [aria-disabled=true]") ||
      busy() || action.closest("[hidden], [aria-hidden=true], [inert], form") ||
      !action.checkVisibility({ visibilityProperty: true })) return;
  const existing = new WeakSet(document.body.querySelectorAll(":scope > a"));
  const expected = name.normalize("NFC");
  const released = new AbortController();
  if (!link) pendingCard = released.signal;
  const target = link ?? window;
  return new Promise<Blob | undefined>(resolve => {
    let candidate: Promise<Blob | undefined> | undefined;
    let received = false;
    let timer: number | undefined;
    function finish() {
      target.removeEventListener("click", receive, true);
      signal.removeEventListener("abort", cancel);
      observer.disconnect();
      clearTimeout(timer);
      if (!link) {
        pendingCard = undefined;
        released.abort();
      }
      resolve(!signal.aborted && url === location.href && primary.isConnected ? candidate : undefined);
    }
    function cancel() {
      // 走査は直ちに返す。ページ側がまだ処理中なら遅れて発行されるリンクの単体保存だけを止める。
      candidate = undefined;
      resolve(undefined);
      if (received) finish();
      else settle();
    }
    function receive(event: Event) {
      const a = event.target;
      if (event.isTrusted || !(a instanceof HTMLAnchorElement)) return;
      const sameName = a.download.normalize("NFC") === expected;
      if (!link) {
        if (a.parentElement !== document.body || existing.has(a) || !a.hasAttribute("download")) return;
        // 中断後に利用者が別のファイルを保存した場合は妨げない。
        if (signal.aborted && !sameName) return;
        if (!sameName && !a.href.startsWith("blob:" + location.origin + "/") && !signedFile(a.href)) return;
      }
      event.preventDefault();
      // Blob URL の破棄前に読み始めるが、候補が複数ならどれも採用しない。
      candidate = !received && sameName && !signal.aborted && url === location.href && primary.isConnected
        ? readFile(a.href, signal, limit) : undefined;
      received = true;
      if (link || signal.aborted || !busy()) finish();
    }
    function settle() {
      clearTimeout(timer);
      if (busy()) return;
      // aria-busy の解除とリンクの発行が別のタスクに分かれることがある。
      if (received) finish();
      else timer = window.setTimeout(finish, 200);
    }
    const observer = new MutationObserver(settle);
    for (const button of buttons) observer.observe(button, { attributes: true, attributeFilter: ["aria-busy"] });
    target.addEventListener("click", receive, true);
    signal.addEventListener("abort", cancel, { once: true });
    action.click();
  });
}

export function generatedFile(el: Element, hasImage: boolean) {
  if (el instanceof HTMLAnchorElement) {
    const text = el.innerText.trim();
    const name = label(el.download) || (text !== el.getAttribute("href") && label(text)) || "file";
    if (el.matches("a[download][href^='blob:']")) {
      const href = el.href;
      return generatedFileReference(name, { blobUrl: href, read: (signal, limit) => readFile(href, signal, limit) });
    }
    // リンクから原本を取得できなくても、画面上の画像は既存の PNG 保存に回す。
    if (hasImage) return;
    if (el.matches("a[href^='sandbox:'], a[href*='/backend-api/files/']") ||
        (el.hasAttribute("download") && (el.origin === location.origin || el.hostname.endsWith(".oaiusercontent.com")))) {
      return generatedFileReference(name, {});
    }
    return;
  }
  const isInline = el.matches(inline);
  if (!isInline && !el.matches(card)) return;
  const primary = isInline ? el : el.querySelector(":scope > button");
  if (!(primary instanceof HTMLButtonElement)) return;
  const actionLabel = primary.getAttribute("aria-label")?.trim() ?? "";
  const download = primary.matches(downloadButton) ? undefined : downloadName(actionLabel);
  const caption = isInline ? primary : primary.nextElementSibling;
  const captions = caption instanceof HTMLElement
    ? [caption, ...caption.querySelectorAll("span")].filter(visible).map(span => span.innerText.trim())
    : [];
  const name = label(download || captions.find(text => text && actionLabel.includes(text)) || captions[0]) || "file";
  // プレビューを開くカードの場合は、同じカード内の専用ボタンだけを使う。
  const action = isInline || download ? primary : el.querySelector<HTMLButtonElement>(downloadButton);
  if (!visible(primary) || !action || (!isInline && !captions.includes(name))) return generatedFileReference(name, {});
  return generatedFileReference(name, {
    key: primary.dataset.generatedFileDownload,
    read: (signal, limit) => requestFile(primary, action, name, signal, limit)
  });
}
