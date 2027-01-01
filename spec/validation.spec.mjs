import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { sameDistribution, validateDistribution, validateFiles, validateManifest, validatePrivacy } from "../scripts/validate.mjs";

const manifest = JSON.parse(readFileSync("src/extension/manifest.json", "utf8"));

it("配布するマニフェストとポップアップの表示制御を確認する", () => {
  validateManifest(manifest);
  expect(readFileSync("src/extension/popup.css", "utf8")).toMatch(/\[hidden\]\s*{\s*display:\s*none\s*!important;\s*}/);
});

it.each([
  { manifest_version: 2 }, { version: "" }, { name: "" }, { icons: {} },
  { action: { ...manifest.action, default_icon: {} } }, { action: {} },
  { permissions: [...manifest.permissions, "storage"] }, { permissions: ["activeTab"] },
  { host_permissions: ["https://chatgpt.com/*"] }, { optional_permissions: ["storage"] },
  { optional_host_permissions: ["<all_urls>"] }, { content_scripts: [{ js: ["content.js"] }] },
  { background: { service_worker: "worker.js" } }
])("許可外の権限や不足している設定を拒否する %j", change => {
  expect(() => validateManifest({ ...manifest, ...change })).toThrow();
});

it.each(["fetch('')", "new XMLHttpRequest()", "navigator.sendBeacon('')"])("外部送信を検出する %s", source => {
  expect(() => validatePrivacy("src/content/test.ts", source)).toThrow(/外部送信/);
});

it("ChatGPT の生成ファイルの読み出し以外の通信や設定変更を拒否する", () => {
  const local = "fetch(`blob:${location.origin}/${id}`, { signal })";
  const signed = 'fetch(`https://${region}.oaiusercontent.com/files/${id}/raw${query}`, ' +
    '{ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal })';
  for (const file of ["src/providers/chatgpt-files.ts", "dist/content.js"]) {
    expect(() => validatePrivacy(file, local + ";" + signed)).not.toThrow();
    for (const invalid of ["fetch(url)", local.replace("blob:", "https:"), local.replace("location.origin", "other"),
      local.replace("signal", 'signal, method: "POST"'), local + ";fetch(url)", local + ";navigator.sendBeacon('')",
      signed.replace("omit", "include"), signed.replace("error", "follow"), signed.replace("no-referrer", "origin"),
      signed.replace("oaiusercontent.com", "oaiusercontent.com.invalid"), signed.replace("signal", 'method: "POST", signal')]) {
      expect(() => validatePrivacy(file, invalid)).toThrow(/外部送信/);
    }
  }
  expect(() => validatePrivacy("dist/popup.js", local)).toThrow(/外部送信/);
});

it.each(["chrome.storage", "localStorage", "sessionStorage", "indexedDB", "caches"])("永続保存を検出する %s", source => {
  expect(() => validatePrivacy("dist/popup.js", source)).toThrow(/永続保存/);
});

const storage = { code: "localStorage.setItem('key', 'value')", error: /永続保存/ };
it.each([
  { file: "src/content.ts", ...storage },
  { file: "dist/content.js", ...storage },
  { file: "temporary/dist/popup.js", dist: "temporary/dist", code: "navigator.sendBeacon('')", error: /外部送信/ }
])("プライバシー検査に実行時のファイルを含む $file", ({ file, dist, code, error }) => {
  const root = mkdtempSync(join(tmpdir(), "handoff-privacy-"));
  try {
    for (const dir of ["src", dist ?? "dist", "scripts", "spec", ".build"]) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, file), code);
    expect(() => validateFiles(root, dist && join(root, dist))).toThrow(error);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("配布物と読み込み先をサブディレクトリまで照合し、過不足と同じ長さの別画像を検出する", () => {
  const root = mkdtempSync(join(tmpdir(), "handoff-compare-"));
  try {
    const built = join(root, "built");
    const loaded = join(root, "loaded");
    for (const dir of [built, loaded]) mkdirSync(join(dir, "icons"), { recursive: true });
    const icon = "icons/icon-16.png";
    writeFileSync(join(built, icon), Buffer.from([1, 2]));
    expect(sameDistribution(built, loaded)).toBe(false);
    writeFileSync(join(loaded, icon), Buffer.from([2, 1]));
    expect(sameDistribution(built, loaded)).toBe(false);
    writeFileSync(join(loaded, icon), Buffer.from([1, 2]));
    expect(sameDistribution(built, loaded)).toBe(true);
    writeFileSync(join(loaded, "old.js"), "");
    expect(sameDistribution(built, loaded)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("配布アイコンの欠落・寸法違いとスクリプトやスタイルの欠落を検出する", () => {
  const dir = mkdtempSync(join(tmpdir(), "handoff-package-"));
  try {
    writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
    mkdirSync(join(dir, "icons"));
    expect(() => validateDistribution(dir)).toThrow(/icon-16.png/);
    writeFileSync(join(dir, manifest.icons[16]), readFileSync(manifest.icons[32]));
    expect(() => validateDistribution(dir)).toThrow(/寸法/);
    for (const icon of Object.values(manifest.icons)) writeFileSync(join(dir, icon), readFileSync(icon));
    writeFileSync(join(dir, "popup.html"), '<script src="/popup.js"></script><link href="/popup.css">');
    for (const file of ["content.js", "worker.js", "popup.js", "popup.css"]) {
      expect(() => validateDistribution(dir)).toThrow(file);
      writeFileSync(join(dir, file), "");
    }
    validateDistribution(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
