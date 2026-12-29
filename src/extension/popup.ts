import { CaptureError } from "../core/conversation";
import type { Failure, Warning } from "../core/conversation";
import { captureReport, connect, tabChannel } from "../protocol/port";
import { receiveBody } from "../protocol/transfer";
import { conversationRoute } from "../providers/routes";
import type { ConversationRoute } from "../providers/routes";
import { copyBody, downloadPayload, prepareDownload, startDownload } from "./delivery";

const element = (id: string) => document.getElementById(id)!;
document.querySelector("img")!.src = chrome.runtime.getURL("icons/icon-48.png");
function warningDetail(reasons: Warning[]) {
  const parts: string[] = [];
  if (reasons.includes("timeout")) parts.push("制限時間に達しました。");
  if (reasons.includes("stalled")) parts.push("読み込みが止まりました。");
  if (reasons.includes("missing-diagram")) parts.push("一部の図のソースコードを取得できませんでした。");
  if (reasons.includes("missing-image")) parts.push("読み取れない画像があります。その画像は名前や説明だけを残します。");
  if (reasons.includes("single-window")) {
    parts.push("発言を照合できず、一度に表示された範囲だけを取得しました。");
  } else {
    if (reasons.includes("gap")) parts.push("発言の番号に抜けがあります。");
    if (reasons.includes("inconsistent-total")) parts.push("発言の総数が一致しません。");
    const unknown = [
      reasons.includes("unknown-start") && "先頭",
      reasons.includes("unknown-end") && "末尾",
      reasons.includes("unknown-total") && "総数",
      reasons.includes("unknown-positions") && "発言の連続性"
    ].filter(Boolean);
    if (unknown.length) parts.push(unknown.join("・") + "を確認できません。");
  }
  return parts.join("");
}

type Stage = "tab" | "inject" | "check" | "capture" | "transfer" | "verify" | "copy" | "save";
type Action = "copy" | "save";
type Report = ReturnType<typeof captureReport>;
let stage: Stage = "tab";
let conversation: ConversationRoute;
let tab: ReturnType<typeof connect>;
let pending: { action: Action; report: Report } | undefined;
let recovery: { report: Report; body: string } | undefined;
let closed = false;

function show(state: "checking" | "ready" | "warning" | "error" | "success", title: string, detail: string) {
  element("status").dataset.state = state;
  element("statusLabel").textContent = title;
  element("statusDetail").textContent = detail;
  element("actions").hidden = state !== "ready" && state !== "success";
  element("warning").hidden = state !== "warning";
  element("recover").hidden = !recovery;
  element("trace").hidden = state !== "error";
  if (state === "error") {
    element("traceId").textContent = "handoff-" + crypto.randomUUID().slice(0, 8);
    element("traceStage").textContent = stage;
  }
}

function close() {
  closed = true;
  pending = recovery = undefined;
  tab?.close();
}

function fail(error: unknown) {
  if (closed) return;
  close();
  const reason: Failure | undefined = error instanceof CaptureError ? error.reason : undefined;
  const reopen = "対象の会話を開き直して、もう一度お試しください。";
  if (reason === "generating") {
    show("error", "回答を生成中です", "回答が完了したら、もう一度拡張機能を開いてください。");
  } else if (reason === "unknown-target" || reason === "empty") {
    show("error", reason === "empty" ? "発言が見つかりません" : "会話を特定できません",
      "ChatGPT、Gemini、Claude で個別の会話を開いてください。");
  } else if (reason === "target-changed") {
    show("error", "会話が切り替わりました", reopen);
  } else if (reason === "turn-conflict" || reason === "order-conflict") {
    show("error", "発言の内容や順序が一致しません", reopen);
  } else if (stage === "save") {
    show("error", "保存を開始できませんでした", reopen);
  } else if (stage === "inject" || reason === "unavailable") {
    show("error", "タブに接続できません", "ページを再読み込みして、もう一度お試しください。");
  } else {
    show("error", "会話を取得できませんでした", reopen);
  }
}

async function initialize() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  const route = conversationRoute(active?.url);
  if (!active?.id || !route) throw new CaptureError("unknown-target");
  stage = "inject";
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: active.id }, world: "ISOLATED", files: ["content.js"]
  });
  if (closed) return;
  if (!injection?.documentId || injection.frameId !== 0) throw new CaptureError("unavailable");
  stage = "check";
  const port = chrome.tabs.connect(active.id, { documentId: injection.documentId, name: tabChannel });
  tab = connect(port, () => fail(new CaptureError("unavailable")));
  if (await tab.request({ type: "check", source: route.source }) !== route.service) throw new CaptureError("unknown-target");
  conversation = route;
  element("service").textContent = route.service;
  element("service").hidden = false;
  show("ready", "この会話を書き出す", "保存時は出典 URL と日時を加えます。画像があれば Markdown と画像を ZIP にまとめます。コピーには画像の名前や説明だけを含めます。");
}

async function capture(action: Action) {
  pending = undefined;
  element("restore").hidden = true;
  stage = "capture";
  const progress = (count: number) => show("checking", count ? `取得中…  ${count} 件を確認` : "発言を取得しています…",
    "画面をスクロールして会話を確認します。閉じると取得を中止します。");
  progress(0);
  const report = captureReport(await tab.request({ type: "capture", includeImages: action === "save" }, progress));
  element("restore").hidden = report.restored;
  if (report.state === "warning") {
    pending = { action, report };
    element("partial").textContent = action === "copy" ? "取得できた分だけコピー" : "取得できた分だけ保存";
    const imageOnly = report.reasons.length === 1 && report.reasons[0] === "missing-image";
    show("warning", `${report.count} 件取得・${imageOnly ? "一部の画像を保存できません" : "全件かどうか未確認"}`,
      warningDetail(report.reasons) +
      (action === "copy" ? "まだコピーしていません。" : "まだ保存していません。"));
    return;
  }
  await transfer(action, report);
}

async function verify(report: Report) {
  stage = "verify";
  const result = await tab.request({ type: "verify", id: report.id });
  if (!result || typeof result !== "object" || !("id" in result) || result.id !== report.id ||
      !("partial" in result) || result.partial !== (report.state === "warning")) {
    throw new CaptureError("invalid-transfer");
  }
  return result;
}

async function transfer(action: Action, report: Report) {
  pending = undefined;
  stage = "transfer";
  show("checking", `${report.count} 件の発言を取得しました`, action === "copy" ? "コピーを準備しています…" : "保存を準備しています…");
  const { id } = report;
  const header = await tab.request({ type: "prepare", id, partial: report.state === "warning" });
  const { body } = await receiveBody(id, header, {
    readChunk: (id, offset) => tab.request({ type: "read", id, offset }),
    verify: () => verify(report)
  });
  if (closed) return;
  if (action === "save") {
    const { markdown, files } = downloadPayload(body);
    return save(report, markdown, files);
  }
  stage = "copy";
  const outcome = await copyBody(id, body, async () => { await verify(report); stage = "copy"; });
  if (closed) return;
  if (outcome !== "copied") {
    recovery = { report, body };
    show("error", outcome === "failed" ? "コピーできませんでした" : "コピー結果を確認できません",
      scope(report) + "を、再取得せずに .md ファイルで保存できます。");
    return;
  }
  await success(report, "コピーしました");
}

function scope(report: Report) {
  return report.state === "warning" ? `取得できた ${report.count} 件のみ` : `全 ${report.count} 件`;
}

async function save(report: Report, body: string, files: Uint8Array[] = []) {
  stage = "save";
  const download = prepareDownload(body, conversation.service, conversation.source, report.title, files);
  if (files.length) await verify(report);
  if (closed) return;
  stage = "save";
  startDownload(download);
  await success(report, files.length ? `画像 ${files.length} 枚を含む ZIP の保存を開始しました` : "保存を開始しました");
}

async function success(report: Report, title: string) {
  await tab.request({ type: "clear", id: report.id });
  show("success", title, scope(report) + (stage === "save" ? "に出典 URL と日時を加えました。" : "をクリップボードにコピーしました。"));
}

element("copy").onclick = () => capture("copy").catch(fail);
element("save").onclick = () => capture("save").catch(fail);
element("retry").onclick = () => { if (pending) capture(pending.action).catch(fail); };
element("partial").onclick = () => { if (pending) transfer(pending.action, pending.report).catch(fail); };
element("recover").onclick = () => {
  if (!recovery) return;
  const { report, body } = recovery;
  recovery = undefined;
  show("checking", "会話を再確認しています…", "");
  verify(report).then(() => save(report, body)).catch(fail);
};
window.addEventListener("pagehide", close, { once: true });
initialize().catch(fail);
