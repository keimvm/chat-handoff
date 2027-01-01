import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

// 起動時の書き込みも記録する。一時ビルドの各実行環境で別々に記録を持つ。
export async function mockClipboard(extension) {
  const mock = `self.copies = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => {
      if (self.deny) throw new Error("private-marker");
      self.copies.push(text);
    } } });`;
  for (const name of ["popup.js", "worker.js"]) {
    const file = join(extension, name);
    await writeFile(file, mock + "\n" + await readFile(file, "utf8"));
  }
}

export async function until(check, label, timeout = 5000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await wait(25);
  } while (Date.now() < end);
  throw new Error(label);
}

// アクションのポップアップは Playwright の通常のタブ一覧には含まれない。
export async function openPopup(browser, id, targetId) {
  await browser.send("Extensions.triggerAction", { id, targetId });
  const popup = await until(async () =>
    (await browser.send("Target.getTargets")).targetInfos.find(t => t.url === `chrome-extension://${id}/popup.html`),
    "ポップアップが起動しない");
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId: popup.targetId });
  let sequence = 0;
  function evaluate(expression) {
    const request = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => done(new Error("ポップアップの応答なし")), 5000);
      function done(error, value) {
        clearTimeout(timer);
        browser.off("Target.receivedMessageFromTarget", onData);
        if (error) reject(error);
        else resolve(value);
      }
      function onData(event) {
        if (event.sessionId !== sessionId) return;
        const message = JSON.parse(event.message);
        if (message.id !== request) return;
        if (message.error || message.result.exceptionDetails) return done(new Error("ポップアップの操作に失敗"));
        done(null, message.result.result.value);
      }
      browser.on("Target.receivedMessageFromTarget", onData);
      browser.send("Target.sendMessageToTarget", {
        sessionId, message: JSON.stringify({ id: request, method: "Runtime.evaluate",
          params: { expression, returnByValue: true, awaitPromise: true } })
      }).catch(done);
    });
  }
  const state = async (expected, timeout) => until(async () =>
    (await evaluate("document.getElementById('status')?.dataset.state")) === expected, "期待する状態に遷移しない " + expected, timeout);
  await until(async () => evaluate("['ready','error'].includes(document.getElementById('status')?.dataset.state)"), "初期判定");
  assert.equal(await evaluate("copies.length"), 0, "ポップアップの起動中にコピーされました");
  return {
    evaluate, state,
    async click(button, expected, timeout) {
      const stateAfterClick = await evaluate(`document.getElementById("${button}").click();
        document.getElementById("status").dataset.state`);
      assert.equal(stateAfterClick, "checking", button + " の処理が開始されませんでした");
      if (expected !== undefined) await state(expected, timeout);
    },
    text: () => evaluate("document.body.innerText"),
    async close() {
      await browser.send("Target.closeTarget", { targetId: popup.targetId });
      await until(async () => !(await browser.send("Target.getTargets")).targetInfos.some(t => t.targetId === popup.targetId),
        "ポップアップが閉じない");
    }
  };
}
