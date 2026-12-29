import { CaptureError } from "../core/conversation";
import type { Reference } from "../core/conversation";

// 表示中の要素は観測値だけに関連付ける。URL や DOM を発言の照合・転送に使わない。
const elements = new WeakMap<Reference, HTMLImageElement>();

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

// 仮想リストで要素が消える前に取り込む。読み込み中なら次の観測でもう一度確認する。
export function scanImages() {
  const captured = new WeakMap<Reference, string>();
  const attempts = new WeakMap<HTMLImageElement, { source: string; png?: string }>();
  let size = 0;
  function observe(saved: Reference, observed: Reference) {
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
  return { observe, captured };
}
