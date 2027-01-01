// 未ログインの実サイトで対象外判定を確認する。会話を開いたり、コピーや保存を実行したりしない。
import { chromium } from "playwright-core";
import { withTestExtension } from "./build.mjs";
import { mockClipboard, openPopup } from "./popup-test.mjs";

const sites = [
  ["ChatGPT", "https://chatgpt.com/"],
  ["Gemini", "https://gemini.google.com/app"],
  ["Claude", "https://claude.ai/"]
];
await withTestExtension(async extension => {
  await mockClipboard(extension);
  const context = await chromium.launchPersistentContext("", {
    headless: false, executablePath: process.env.CHROME || chromium.executablePath(),
    args: ["--enable-unsafe-extension-debugging", "--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });

  try {
    const browser = await context.browser().newBrowserCDPSession();
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 5000 });
    const id = new URL(worker.url()).host;
    const page = context.pages()[0];
    console.log("Chrome", context.browser().version());
    for (const [name, url] of sites) {
      try {
        const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
        if (!response?.ok() || new URL(page.url()).origin !== new URL(url).origin) {
          throw new Error("対象サイトを表示できませんでした");
        }
        await page.getByRole("button", { name: /ログイン|Sign in|Log in|Continue with Google|Google で続行/i })
          .or(page.getByRole("link", { name: /ログイン|Sign in|Log in/i })).first().waitFor({ state: "visible", timeout: 15000 });
        const { targetInfos } = await browser.send("Target.getTargets", { filter: [{ type: "tab" }] });
        const tab = targetInfos.find(t => t.url === page.url());
        if (!tab) throw new Error("タブが見つかりません");
        const popup = await openPopup(browser, id, tab.targetId);
        try {
          await popup.state("error");
          if (!await popup.evaluate(`document.querySelector('#actions').hidden &&
              document.querySelector('#traceStage').textContent === "tab" &&
              document.querySelector('#statusLabel').textContent === "会話を特定できません"`)) {
            throw new Error("対象外の画面で操作を停止できませんでした");
          }
          console.log("OK", name, "未ログインの画面で注入前に停止");
        } finally {
          await popup.close();
        }
      } catch (error) {
        console.error(name, "確認失敗", error.message.split("\n")[0].replace(/https?:\S+/g, "[url]"));
        process.exitCode = 1;
      }
    }
  } finally {
    await context.close();
  }
});
