// Chrome for Testing の一時プロファイルに配布物を読み込む。通信とクリップボードは模擬する。
import assert from "node:assert/strict";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { withTestExtension } from "./build.mjs";
import { openPopup, until } from "./popup-test.mjs";
import { chromium } from "playwright-core";
import { verifyProviders } from "./verify-providers.mjs";
import { verifyChatGPTHistory } from "./verify-chatgpt-history.mjs";
import { verifyImages } from "./verify-images.mjs";
import { verifyGeneratedFiles } from "./verify-generated-files.mjs";

const suites = {
  popup: verifyPopup, providers: verifyProviders, history: verifyChatGPTHistory,
  images: verifyImages, files: verifyGeneratedFiles
};
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !Object.hasOwn(suites, args[0]))) {
  console.error("使い方は pnpm test:popup [" + Object.keys(suites).join("|") + "] です。");
  process.exit(2);
}

await withTestExtension(async (extension, temp) => {
  const downloads = join(temp, "downloads");
  await mkdir(downloads);
  const context = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME || chromium.executablePath(), headless: true,
    args: ["--enable-unsafe-extension-debugging", "--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });
  try {
    const page = context.pages()[0];
    const browser = await context.browser().newBrowserCDPSession();
    await browser.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 5000 });
    const id = new URL(worker.url()).host;
    await worker.evaluate(() => {
      self.copies = [];
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => {
        if (self.deny) throw new Error("private-marker");
        self.copies.push(text);
      } } });
    });
    const source = "https://chatgpt.com/g/g-p-example/c/synthetic";
    await context.route("**/*", route => route.fulfill({ contentType: "text/html; charset=utf-8", body: `
      <title>経過/報告: 要点?</title>
      <main data-branch-id="original" style="height:300px; overflow:auto">
        <article data-testid="conversation-turn-1" data-message-author-role="user" data-message-id="one"
          aria-posinset="1" aria-setsize="2">質問</article>
        <article data-testid="conversation-turn-2" data-message-author-role="assistant" data-message-id="two"
          aria-posinset="2" aria-setsize="2">回答</article>
      </main><aside>private-marker</aside>
    ` }));
    await page.goto(source + "?key=private-marker");
    const [tab] = (await browser.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos;
    const open = () => openPopup(browser, id, tab.targetId);
    const expected = "## Conversation\n\n### User\n\n質問\n\n### Assistant\n\n回答\n";
    const fileNames = async () => (await readdir(downloads)).filter(file => /\.(md|zip)$/.test(file));
    const checkedFiles = new Set();
    async function checkDownload(number, title, service = "ChatGPT", url = source, body = expected) {
      const files = await until(async () => {
        const names = await fileNames();
        return names.length === number && names;
      }, "保存ファイルがない");
      const file = files.find(name => !checkedFiles.has(name));
      assert.equal(file?.replace(/_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.md$/, ""), title);
      checkedFiles.add(file);
      const text = await readFile(join(downloads, file), "utf8");
      assert.ok(text.startsWith("# " + service + " Conversation Export\n\n- Source: " + url + "\n- Exported at: "));
      assert.ok(text.endsWith("\n\n" + body));
      assert.ok(!text.includes("private-marker"));
      return text;
    }

    const selected = args.length ? [suites[args[0]]] : Object.values(suites);
    for (const verify of selected) {
      await verify({ page, open, worker, downloads, checkDownload, fileNames, expected });
    }
  } finally {
    await context.close();
  }
});

async function verifyPopup({ page, open, worker, checkDownload, fileNames, expected }) {
  const changeTotal = count => page.evaluate(n => {
    for (const row of document.querySelectorAll("article")) row.setAttribute("aria-setsize", n);
  }, count);
  let popup = await open();
  await popup.state("ready");
  assert.deepEqual(await popup.evaluate(`[...document.querySelectorAll("button:enabled")]
    .filter(button => button.checkVisibility()).map(button => [
      button.id,
      document.getElementById(button.getAttribute("aria-labelledby")).innerText,
      document.getElementById(button.getAttribute("aria-describedby")).innerText
    ])`), [
    ["copy", "テキストだけをコピー", "Markdown 形式（添付は名前や説明のみ）"],
    ["save", "会話を ZIP で保存", "画像・生成ファイルのみ同梱。なければ .md"]
  ]);
  assert.equal(await popup.evaluate("document.getElementById('status').checkVisibility()"), false);
  await popup.click("copy");
  await popup.state("success");
  assert.deepEqual(await popup.evaluate("copies"), [expected]);
  assert.equal(await popup.evaluate("document.getElementById('status').innerText"), "全 2 件をクリップボードにコピーしました。");
  await popup.click("save");
  await popup.state("success");
  assert.equal(await popup.evaluate("document.getElementById('statusLabel').innerText"), "Markdown（.md）の保存を開始");
  await checkDownload(1, "経過 報告 要点");
  console.log("OK 操作名と補足、全件のコピーと .md ファイルの名前・内容");

  await changeTotal(3);
  await page.evaluate(() => { document.title = "変更後の会話名"; });
  await popup.click("save");
  await popup.state("warning");
  assert.match(await popup.text(), /2 件取得/);
  assert.equal((await fileNames()).length, 1);
  await popup.click("retry");
  await popup.state("warning");
  await popup.click("partial");
  await popup.state("success");
  assert.match(await popup.text(), /2 件のみ/);
  await checkDownload(2, "変更後の会話名");
  await popup.click("copy");
  await popup.state("warning");
  assert.deepEqual(await popup.evaluate("copies"), [expected]);
  await popup.close();
  popup = await open();
  await popup.state("ready");
  assert.deepEqual(await popup.evaluate("copies"), []);
  assert.equal((await fileNames()).length, 2);
  await popup.click("copy");
  await popup.state("warning");
  await changeTotal(2);
  await popup.click("retry");
  await popup.state("success");
  assert.deepEqual(await popup.evaluate("copies"), [expected]);
  console.log("OK 出力前の警告・部分保存・再試行");

  await changeTotal(3);
  await popup.click("copy");
  await popup.state("warning");
  await page.evaluate(() => { document.querySelector("main").dataset.branchId = "changed"; });
  await popup.click("partial");
  await popup.state("error");
  assert.deepEqual(await popup.evaluate("copies"), [expected]);
  assert.match(await popup.text(), /切り替わりました/);
  await popup.close();
  console.log("OK 同じ URL での分岐変更を検知");

  popup = await open();
  await popup.state("ready");
  await popup.evaluate("window.deny = true");
  await page.evaluate(() => { document.title = "コピー失敗"; });
  await worker.evaluate(() => { self.deny = true; });
  await popup.click("copy");
  await popup.state("warning");
  await popup.click("partial");
  await popup.state("error");
  assert.match(await popup.text(), /テキストを \.md で保存/);
  assert.match(await popup.text(), /診断情報/);
  assert.doesNotMatch(await popup.text(), /Trace ID|handoff-|private-marker|質問|回答/);
  await popup.evaluate("document.querySelector('#trace summary').click()");
  assert.match(await popup.text(), /Trace ID/);
  assert.match(await popup.text(), /handoff-[0-9a-f]{8}/);
  assert.equal(await popup.evaluate("document.getElementById('traceStage').innerText"), "copy");
  assert.doesNotMatch(await popup.text(), /private-marker|質問|回答/);
  await page.evaluate(() => { document.querySelector("article").textContent = "再取得禁止"; });
  await popup.click("recover");
  await popup.state("success");
  assert.doesNotMatch(await popup.text(), /診断情報|Trace ID/);
  await checkDownload(3, "コピー失敗");
  console.log("OK コピー失敗時の部分保存と診断情報");

  await changeTotal(2);
  const long = "長文🔎".repeat(30000);
  await page.evaluate(text => { document.querySelector("article").textContent = text; }, long);
  await worker.evaluate(() => { self.deny = false; });
  await popup.click("copy");
  await page.waitForFunction(() => document.querySelector("main").scrollTop > 0);
  await page.waitForFunction(() => document.querySelector("main").scrollTop === 0);
  await popup.state("success");
  assert.deepEqual(await worker.evaluate(() => self.copies), [expected.replace("質問", long)]);
  await popup.close();
  console.log("OK ワーカーへの分割転送とコピー");

  await page.evaluate(() => {
    const main = document.querySelector("main");
    main.firstElementChild.textContent = "質問";
    main.firstElementChild.style.height = "10000px";
    main.scrollTop = 5400;
  });
  popup = await open();
  await popup.click("save");
  await page.waitForFunction(() => document.querySelector("main").scrollTop < 5400);
  await popup.close();
  popup = await open();
  await popup.state("ready");
  assert.equal(await page.locator("main").evaluate(main => main.scrollTop), 5400);
  assert.equal((await fileNames()).length, 3);
  await popup.close();
  console.log("OK 取得中の切断・位置復元・直後の再接続");

  await page.evaluate(() => {
    const main = document.querySelector("main");
    main.innerHTML = '<section style="height:3600px;position:relative"></section>';
    main.scrollTop = 1867;
    main.onscroll = () => {
      const start = Math.floor(main.scrollTop / 60);
      main.firstElementChild.replaceChildren();
      for (let i = start; i < Math.min(60, start + 6); i++) {
        const row = document.createElement("article");
        row.style.cssText = "position:absolute;height:60px;top:" + i * 60 + "px";
        row.dataset.testid = "conversation-turn-" + (i - start);
        row.dataset.messageId = "message-" + i;
        row.dataset.messageAuthorRole = i % 2 ? "assistant" : "user";
        row.setAttribute("aria-posinset", i + 1);
        row.setAttribute("aria-setsize", 60);
        row.textContent = "発言 " + i;
        main.firstElementChild.append(row);
      }
    };
    main.onscroll();
  });
  popup = await open();
  await popup.click("copy");
  await page.waitForFunction(() => document.querySelector("main").scrollTop < 1867);
  assert.match(await popup.text(), /コピーの準備中/);
  assert.equal(await popup.evaluate("document.querySelectorAll('#actions button:disabled').length"), 2);
  assert.match(await popup.text(), /件を確認/);
  await popup.state("success");
  assert.equal(await popup.evaluate("document.querySelectorAll('#actions button:enabled').length"), 2);
  const messages = Array.from({ length: 60 }, (_, i) =>
    "### " + (i % 2 ? "Assistant" : "User") + "\n\n発言 " + i);
  assert.deepEqual(await popup.evaluate("copies"), ["## Conversation\n\n" + messages.join("\n\n") + "\n"]);
  assert.equal(await page.locator("main").evaluate(main => main.scrollTop), 1867);
  await popup.close();
  console.log("OK 仮想リストでの進捗・発言順・閲覧位置の復元");

  await page.evaluate(() => {
    const button = document.createElement("button");
    button.dataset.testid = "stop-button";
    document.body.append(button);
  });
  popup = await open();
  await popup.state("error");
  assert.match(await popup.text(), /生成中/);
  await popup.close();
  await page.goto("https://chatgpt.com/share/unsupported");
  popup = await open();
  await popup.state("error");
  assert.ok(await popup.evaluate("document.getElementById('actions').hidden"));
  assert.match(await popup.text(), /会話を特定できません/);
  await popup.close();
  console.log("OK 生成中と対象外の画面では出力不可");
}
