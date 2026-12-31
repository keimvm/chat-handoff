import { CaptureError, captureLimits } from "../core/conversation";
import type { Reference } from "../core/conversation";

// 表示中の要素は観測値だけに関連付ける。URL や DOM を発言の照合・転送に使わない。
const elements = new WeakMap<Reference, HTMLImageElement>();
interface GeneratedFile {
  key?: string;
  blobUrl?: string;
  read?: (signal: AbortSignal, limit: number) => Promise<Blob | undefined>;
}
const downloads = new WeakMap<Reference, GeneratedFile>();

export function generatedFileReference(name: string, file: GeneratedFile): Reference {
  const reference: Reference = { kind: "file", name };
  downloads.set(reference, file);
  return reference;
}

export function imageReference(image: HTMLImageElement, fields: Omit<Reference, "kind">): Reference {
  const reference: Reference = { kind: "image", ...fields };
  elements.set(reference, image);
  return reference;
}

const maxPixels = 16 * 1024 * 1024;
const maxEncoded = 32 * 1024 * 1024;

function readPng(image: HTMLImageElement) {
  let { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > maxPixels) return;
  // 寸法指定のない SVG は naturalWidth が 300px 以下になる。表示された図の文字を読める大きさで描く。
  const diagram = /^data:image\/svg\+xml[;,]|\.svg(?:[?#]|$)/i.test(image.currentSrc) ||
    (image.currentSrc.startsWith("blob:") && (width === 300 || height === 150) && image.width > width);
  if (diagram) {
    const scale = Math.min(Math.sqrt(maxPixels / (width * height)),
      Math.max(1, image.width * devicePixelRatio / width));
    width = Math.floor(width * scale);
    height = Math.floor(height * scale);
  }
  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    if (diagram) {
      // 図の白文字や半透明の塗りが、展開先の背景色で消えないようにする。
      for (let el: Element | null = image; el; el = el.parentElement) {
        const color = getComputedStyle(el).backgroundColor;
        if (!color.startsWith("rgb(")) continue;
        context.fillStyle = color;
        context.fillRect(0, 0, width, height);
        break;
      }
    }
    context.drawImage(image, 0, 0, width, height);
    const prefix = "data:image/png;base64,";
    const data = canvas.toDataURL("image/png");
    if (data.startsWith(prefix)) return data.slice(prefix.length);
  } catch (error) {
    // 別オリジンなどで読めない画像は再取得せず、出力前に警告する。
    if (!(error instanceof DOMException)) throw error;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function base64(blob: Blob, signal: AbortSignal) {
  return new Promise<string | undefined>(resolve => {
    const reader = new FileReader();
    const cancel = () => reader.abort();
    signal.addEventListener("abort", cancel, { once: true });
    reader.onloadend = () => {
      signal.removeEventListener("abort", cancel);
      const result = reader.result;
      resolve(typeof result === "string" ? result.slice(result.indexOf(",") + 1) : undefined);
    };
    reader.readAsDataURL(blob);
  });
}

// 仮想リストから消える前に取り込む。生成ファイルの操作は同じ発言の同じ添付につき一度だけ。
export function scanAttachments() {
  const captured = new WeakMap<Reference, string | undefined>();
  const attempts = new WeakMap<HTMLImageElement, { source: string; png?: string }>();
  const keys = new WeakMap<Reference, string | undefined>();
  const blobUrls = new WeakMap<Reference, string>();
  let pending: { item: Reference; read: NonNullable<GeneratedFile["read"]> } | undefined;
  let elapsedMs = 0;
  let size = 0;
  function observe(saved: Reference, observed: Reference, identified: boolean) {
    if (saved.kind === "file") {
      const file = downloads.get(observed);
      if (keys.has(saved) && (!file || file.key !== keys.get(saved))) throw new CaptureError("turn-conflict");
      if (!file) return;
      keys.set(saved, file.key);
      // 照合できない発言は観測ごとに別の添付になる。ボタンの反復操作を避け、名前だけを残す。
      if (!identified || !file.read || pending) return;
      // 再描画で発行し直された Blob は URL が違っても同じ添付の可能性がある。中身を比較する。
      const changedUrl = file.blobUrl && file.blobUrl !== blobUrls.get(saved);
      if (captured.has(saved) && !changedUrl) return;
      if (elapsedMs >= captureLimits.filesMs || (size >= maxEncoded && !captured.has(saved))) {
        size -= captured.get(saved)?.length ?? 0;
        captured.delete(saved);
        return;
      }
      if (file.blobUrl) blobUrls.set(saved, file.blobUrl);
      pending = { item: saved, read: file.read };
      return;
    }
    const image = elements.get(observed);
    if (!image?.complete || !image.naturalWidth || !image.naturalHeight) return;
    const source = image.currentSrc;
    let attempt = attempts.get(image);
    if (!attempt || attempt.source !== source) {
      const png = size < maxEncoded ? readPng(image) : undefined;
      attempt = { source, png: png && size + png.length <= maxEncoded ? png : undefined };
      attempts.set(image, attempt);
    }
    const previous = captured.get(saved);
    if (previous && attempt.png && previous !== attempt.png) throw new CaptureError("turn-conflict");
    if (!previous && attempt.png && size + attempt.png.length <= maxEncoded) {
      size += attempt.png.length;
      captured.set(saved, attempt.png);
    }
  }
  async function resolve(signal: AbortSignal) {
    if (!pending || signal.aborted) return false;
    const { item, read } = pending;
    pending = undefined;
    const start = performance.now();
    const previous = captured.get(item);
    size -= previous?.length ?? 0;
    captured.set(item, undefined);
    const remaining = Math.ceil(captureLimits.filesMs - elapsedMs);
    const timeout = AbortSignal.timeout(Math.min(captureLimits.perFileMs, remaining));
    const reading = AbortSignal.any([signal, timeout]);
    const limit = Math.floor((maxEncoded - size) / 4) * 3;
    const blob = await read(reading, limit);
    if (blob && !reading.aborted && blob.size <= limit) {
      const data = await base64(blob, reading);
      if (data !== undefined && !reading.aborted) {
        if (previous !== undefined && data !== previous) throw new CaptureError("turn-conflict");
        captured.set(item, data);
        size += data.length;
      }
    }
    elapsedMs = Math.min(captureLimits.filesMs, elapsedMs + performance.now() - start);
    return true;
  }
  return {
    observe, resolve, captured,
    get elapsedMs() { return elapsedMs; },
    isGenerated: (item: Reference) => keys.has(item)
  };
}
