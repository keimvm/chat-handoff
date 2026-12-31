import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withTestExtension } from "./build.mjs";

const sizes = [16, 32, 48, 128];
const permissions = ["activeTab", "clipboardWrite", "scripting"];

export function validateManifest(manifest) {
  if (manifest?.manifest_version !== 3 || !manifest.name || !manifest.version) {
    throw new Error("拡張名・バージョン・Manifest V3 の指定が必要です");
  }
  if (!Array.isArray(manifest.permissions) || manifest.permissions.length !== permissions.length ||
      !permissions.every(permission => manifest.permissions.includes(permission)) ||
      ["host_permissions", "optional_host_permissions", "optional_permissions", "content_scripts"].some(key => key in manifest)) {
    throw new Error("許可されていない権限または静的なスクリプト登録があります");
  }
  if (manifest.action?.default_popup !== "popup.html" || manifest.background?.service_worker !== "worker.js" ||
      manifest.background.type !== "module") {
    throw new Error("ポップアップまたはワーカーの設定が不正です");
  }
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    for (const size of sizes) {
      if (icons?.[size] !== `icons/icon-${size}.png`) throw new Error(`アイコンの指定が不正です (${size}px)`);
    }
  }
}

export function validateDistribution(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  validateManifest(manifest);
  for (const size of sizes) {
    const file = manifest.icons[size];
    const header = readFileSync(join(dir, file)).subarray(0, 24);
    if (header.length < 24 || header.toString("hex", 0, 8) !== "89504e470d0a1a0a" ||
        header.toString("ascii", 12, 16) !== "IHDR" || header.readUInt32BE(16) !== size || header.readUInt32BE(20) !== size) {
      throw new Error(`PNG 形式または寸法が不正です (${file})`);
    }
  }
  const popup = readFileSync(join(dir, "popup.html"), "utf8");
  if (!popup.includes('src="/popup.js"')) throw new Error("ポップアップのスクリプトが未指定です");
  const assets = Array.from(popup.matchAll(/(?:src|href)="\/([^"]+)"/g), match => match[1]);
  for (const file of ["content.js", "worker.js", ...assets]) {
    if (!existsSync(join(dir, file))) throw new Error(`配布ファイルがありません (${file})`);
  }
}

export function validatePrivacy(file, source) {
  // 生成ファイルの読み出しに限り、固定の宛先とオプションを持つ GET だけを許可する。
  if (/(?:^|\/)(?:src\/providers\/chatgpt-files\.ts|dist\/content\.js)$/.test(file.replaceAll("\\", "/"))) {
    const local = /\bfetch\(`blob:\$\{location\.origin\}\/\$\{[\w$]+\}`,\s*\{\s*signal(?::\s*[\w$]+)?\s*\}\)/;
    const signed = /\bfetch\(`https:\/\/\$\{[\w$]+\}\.oaiusercontent\.com\/files\/\$\{[\w$]+\}\/raw\$\{[\w$]+\}`,\s*\{\s*credentials:\s*["`]omit["`],\s*redirect:\s*["`]error["`],\s*referrerPolicy:\s*["`]no-referrer["`],\s*signal(?::\s*[\w$]+)?\s*\}\)/;
    source = source.replace(local, "").replace(signed, "");
  }
  if (/\bfetch\s*\(|\bXMLHttpRequest\b|\bnavigator\.sendBeacon\s*\(/.test(source)) {
    throw new Error(`外部送信 API は使用できません (${file})`);
  }
  if (/\b(chrome\.storage|localStorage|sessionStorage|indexedDB|caches)\b/.test(source)) {
    throw new Error(`永続保存 API は使用できません (${file})`);
  }
}

export function validateFiles(root, distribution = join(root, "dist")) {
  for (const dir of ["src", "dist", "scripts", "spec", ".build"]) {
    const base = dir === "dist" ? distribution : join(root, dir);
    for (const file of readdirSync(base, { recursive: true })) {
      const path = join(base, file);
      if (/\.m?js$/.test(file)) execFileSync(process.execPath, ["--check", path], { stdio: "inherit" });
      if ((dir === "src" || dir === "dist") && /\.[cm]?[jt]s$/.test(file)) {
        validatePrivacy(path, readFileSync(path, "utf8"));
      }
    }
  }
}

// 同じバージョンで作られた別ビルドもある。比較先のコードは実行しない。
export function sameDistribution(built, loaded) {
  const expected = readdirSync(built, { withFileTypes: true });
  const actual = new Map(readdirSync(loaded, { withFileTypes: true }).map(entry => [entry.name, entry]));
  return expected.length === actual.size && expected.every(entry => {
    const other = actual.get(entry.name);
    if (!other) return false;
    const a = join(built, entry.name);
    const b = join(loaded, entry.name);
    if (entry.isDirectory()) return other.isDirectory() && sameDistribution(a, b);
    return entry.isFile() && other.isFile() && readFileSync(a).equals(readFileSync(b));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(import.meta.dirname, "..");
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--compare" || !args[1])) {
    console.error("使い方は pnpm validate [--compare 読み込み先] です。");
    process.exitCode = 2;
  } else {
    await withTestExtension(dir => {
      validateDistribution(dir);
      validateFiles(root, dir);
      console.log("配布物・構文・プライバシー検査に合格しました。");
      if (!args.length) return;
      if (!sameDistribution(dir, args[1])) {
        console.error("配布物と指定先のファイルが不一致です。");
        process.exitCode = 1;
      } else {
        console.log("配布物と指定先の全ファイルが一致しました。ブラウザの再読み込みは未確認です。");
      }
    });
  }
}
