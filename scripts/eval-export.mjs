import { hash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

// Computer Use でも関数単体で使えるよう、画面の読み取りやファイル操作とは分離する。
export function evaluateExport(markdown, { source, status, turns }) {
  const compact = text => text.replace(/\s/g, "");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // 重なりの照合は同じ発言の内部だけ。別の発言は同じ文面でも結合しない。
  function join(windows) {
    if (!Array.isArray(windows) || !windows.length) return null;
    let text = compact(windows[0]);
    for (const part of windows.slice(1)) {
      const next = compact(part);
      let overlap = 0;
      // 句読点 1 文字だけの一致や複数通りの接続を根拠にしない。
      for (let i = Math.max(0, text.length - next.length); i < text.length - 1; i++) {
        if (text[i] !== next[0]) continue;
        if (!next.startsWith(text.slice(i))) continue;
        if (overlap) return null;
        overlap = text.length - i;
      }
      if (!overlap || overlap === next.length) return null;
      text += next.slice(overlap);
    }
    return text;
  }

  const failures = [];
  const header = markdown.match(/^# ChatGPT Conversation Export\n\n- Source: (\S+)\n- Exported at: (\S+)\n\n## Conversation\n\n/);
  const conversation = /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\/(?:g\/g-p-[\w-]+\/)?c\/[\w-]+\/?$/;
  const share = /^https:\/\/chatgpt\.com\/share\/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}\/?$/i;
  if (!header || header[1] !== source || !(conversation.test(source) || share.test(source)) ||
      new Date(header[2]).toJSON() !== header[2]) failures.push("header");
  const actual = markdown.slice(header?.[0].length ?? 0).split(/(?=^### (?:User|Assistant)\n\n)/m);
  if (!turns.length || actual.length !== turns.length) failures.push("count");
  if (status !== `全 ${turns.length} 件に出典 URL と日時を加えました。`) failures.push("status");
  const shared = turns.some(turn => turn.shared !== undefined);
  const metrics = turns.map((turn, i) => {
    const fail = name => failures.push(`${i + 1}:${name}`);
    const part = actual[i] ?? "";
    const prefix = `### ${turn.role}\n\n`;
    if (!["User", "Assistant"].includes(turn.role) || !part.startsWith(prefix)) fail("role");
    // 図の中では空白も原文の一部。本文には発言内の位置だけを残して別に照合する。
    const diagrams = [];
    const content = part.slice(prefix.length).replace(/^(`{3,})mermaid\n([\s\S]*?)\n\1$/gm, (_, fence, code) => {
      diagrams.push(code);
      return "{{mermaid:" + diagrams.length + "}}";
    });
    if (!same(diagrams, turn.mermaid ?? [])) fail("mermaid");
    const [body, ...refs] = content.trim().split(/^Referenced Attachments:\n/m);
    const attachments = refs.join("").trim().split("\n").filter(Boolean);
    if (refs.length > 1 || !same(attachments, turn.attachments ?? [])) fail("attachments");
    if (/^`{3,}/m.test(body)) fail("unsupported-code");
    const links = [];
    const tables = [];
    const blocks = body.trim().replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\n]+)\)/g, (_, label, url) => {
      links.push(url);
      return label;
    }).split("\n\n");
    const text = compact(blocks.map(block => {
      const lines = block.split("\n");
      if (!/^\|(?: --- \|)+$/.test(lines[1])) return block.replace(/^(?:> |- )/gm, "");
      const cols = lines[1].split("|").length - 2;
      if (!lines.every(line => line.startsWith("| ") && line.endsWith(" |") &&
          line.split(/(?<!\\)\|/).length === cols + 2)) fail("table-boundary");
      tables.push([lines.length - 1, cols]);
      lines.splice(1, 1);
      return lines.join("").replace(/(?<!\\)\|/g, "").replaceAll("\\|", "|");
    }).join(""));
    if (!same(tables, turn.tables ?? [])) fail("tables");
    if (!same(links, turn.links ?? [])) fail("links");
    let previous = -1;
    for (const heading of turn.headings ?? []) {
      previous = blocks.indexOf(heading, previous + 1);
      if (previous < 0) { fail("heading"); break; }
    }
    const original = join(turn.windows);
    if (original === null || (!original && !attachments.length)) fail("coverage");
    else if (original !== text) fail("text");
    if (shared && (original === null || join(turn.shared) !== original)) fail("share");
    const references = attachments.filter(line => line.startsWith("- ")).length;
    const characters = [...text.replace(/\{\{mermaid:\d+\}\}/g, "")].length;
    return { characters, tables: tables.length, links: links.length, references, mermaid: diagrams.length };
  });
  return { pass: !failures.length, shared, metrics, failures };
}

function attachmentPaths(reference) {
  const attachments = reference.turns.flatMap(turn => turn.attachments ?? []);
  const images = attachments.map(line => line.match(/^  - !\[Image \d+\]\((images\/\d+\.png)\)$/)?.[1]).filter(Boolean);
  const generated = attachments.map(line => line.match(/^- File: \[.*\]\((files\/[^)]+)\)$/)?.[1])
    .filter(Boolean).map(decodeURIComponent);
  return { images, generated };
}

// この拡張が保存した ZIP をディスクに展開せず、添付の期待値からファイルの過不足を判定する。
export function evaluateZip(bytes, reference) {
  const names = [];
  const files = unzipSync(bytes, { filter: entry => {
    names.push(entry.name);
    return entry.compression === 0 && entry.originalSize === entry.size;
  } });
  const markdown = new TextDecoder("utf-8", { fatal: true }).decode(files["conversation.md"]);
  const result = evaluateExport(markdown, reference);
  const { images, generated } = attachmentPaths(reference);
  const paths = [...images, ...generated];
  result.attachmentBytes = "unchecked";
  if (!paths.length || new Set(paths).size !== paths.length || names.length !== paths.length + 1 ||
      !generated.every(name => /^files\/[^/\\]+$/.test(name) && name !== "files/." && name !== "files/.." && files[name]) ||
      !images.every(name => files[name]?.length >= 24 &&
        Buffer.from(files[name].subarray(0, 8)).toString("hex") === "89504e470d0a1a0a")) {
    result.failures.push(generated.length ? "files" : "images");
  } else if (reference.attachmentSha256 !== undefined) {
    // 出力 ZIP とは独立に取得した原本を使う。部分的な照合を全件一致にしない。
    const expected = reference.attachmentSha256;
    if (!expected || typeof expected !== "object" || Array.isArray(expected) ||
        Object.keys(expected).length !== paths.length ||
        !paths.every(path => typeof expected[path] === "string" && /^[a-f0-9]{64}$/.test(expected[path]))) {
      throw new TypeError("全添付の原本の SHA-256 が必要です");
    }
    const match = paths.every(path => hash("sha256", files[path]) === expected[path]);
    result.attachmentBytes = match ? "matched" : "mismatch";
    if (!match) result.failures.push("attachment-bytes");
  }
  result.pass = !result.failures.length;
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new TypeError("照合対象は 1 件です");
    const [reference, file] = process.argv.slice(2);
    const expected = JSON.parse(readFileSync(reference, "utf8"));
    const zip = file.endsWith(".zip");
    const result = zip ? evaluateZip(readFileSync(file), expected) :
      evaluateExport(readFileSync(file, "utf8"), expected);
    if (!zip) {
      const { images, generated } = attachmentPaths(expected);
      if (images.length || generated.length || expected.attachmentSha256 !== undefined) {
        result.failures.push("archive");
        result.pass = false;
      }
    }
    console.log(JSON.stringify(result));
    if (!result.pass) process.exitCode = 1;
  } catch {
    // JSON の構文エラーにも入力の一部が入る。実データはログに出さない。
    console.error("照合用 JSON と保存した Markdown または ZIP を確認してください。使い方は docs/validation.md を参照してください。");
    process.exitCode = 2;
  }
}
