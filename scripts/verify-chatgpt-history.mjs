import assert from "node:assert/strict";
import { evaluateExport } from "./eval-export.mjs";

// 実画面の発言順、図の配置、出典の総数を、元の会話本文や URL を使わずに再現する。
const source = "https://chatgpt.com/c/history-eval";
const diagrams = [8, 8, 8, 9, 19, 20, 11].map((lines, i) => [
  "graph TD", ...Array.from({ length: lines - 1 }, (_, j) => `  N${i}_${j} --> N${i}_${j + 1}`)
].join("\n"));
const fenced = code => "```mermaid\n" + code + "\n```";
const indicator = '<div role="status"><span data-loading-indicator>読み込み中</span></div>';

export function historyFixture() {
  const rows = [];
  const turns = [];
  const expected = [];
  for (let i = 1; i <= 9; i++) {
    const question = "質問 " + i;
    const attachments = i === 2 ? ["- File: 観測記録.pdf"] : [];
    const card = i === 2 ? `<div><button aria-busy="false" aria-label="観測記録.pdf"></button>
      <span><span>観測記録.pdf</span></span>
      <button aria-busy="false" aria-label="private-marker"></button><span><span>別の操作</span></span></div>` : "";
    rows.push(`<section data-turn="user" data-message-id="u${i}">${card}
      <div data-content-search-unit-key="t${i}:0:user"><div data-user-message-bubble>${question}</div></div>
      ${i === 5 ? "<button>回答を停止しました</button>" : ""}</section>`);
    turns.push({ role: "User", windows: [question], attachments });
    expected.push("### User\n\n" + question + (attachments.length ? "\n\nReferenced Attachments:\n" + attachments[0] : ""));
    if (i === 5) continue;

    const title = "回答 " + i;
    const text = "地点ごとの観測結果を記録します。".repeat(i === 6 ? 280 : 130);
    const html = [`<h3>${title}</h3><p>${text}</p>`];
    const plain = [title, text];
    const markdown = [title, text];
    const indices = [[0, 1], [2], [3, 4], [5, 6]][i - 1] ?? [];
    indices.forEach((index, n) => {
      const label = "経路 " + (index + 1);
      html.push(`<span>${label}</span><div data-graph="${index}"></div>`);
      plain.push(label, `{{mermaid:${n + 1}}}`);
      markdown.push(label, fenced(diagrams[index]));
    });
    const count = [5, 4, 5, 5, 0, 17, 4, 5, 5][i - 1];
    const links = Array.from({ length: count }, (_, j) => `https://example.invalid/${i}/${j}`);
    html.push("<p>" + links.map((url, j) => {
      const icon = i === 6 && j < 13 ? '<img alt="private-marker" width="12" height="12" style="opacity:0">' : "";
      return `<a data-testid="chatgpt-citation" href="${url}">${icon}出典${j}</a>`;
    }).join("、") + "</p>");
    plain.push(links.map((_, j) => "出典" + j).join("、"));
    markdown.push(links.map((url, j) => `[出典${j}](${url})`).join("、"));
    rows.push(`<section data-turn="assistant" data-message-id="a${i}"><div class="markdown">${html.join("")}</div></section>`);
    turns.push({ role: "Assistant", windows: [plain.join("\n")], headings: [title], links, mermaid: indices.map(n => diagrams[n]) });
    expected.push("### Assistant\n\n" + markdown.join("\n\n"));
  }
  return {
    rows, body: "## Conversation\n\n" + expected.join("\n\n") + "\n",
    reference: { source, status: "全 17 件に出典 URL と日時を加えました。", turns }
  };
}

// スクロール中は重なりのある範囲だけ見せる。表示前の図、ホバー時のメニュー、既に開いている原文を混在させる。
async function loadHistory(page, rows, stalled) {
  await page.goto(source);
  await page.setContent(`<style>
    main{height:540px;overflow:auto;overflow-anchor:none;position:relative}
    section{min-height:80px;display:flow-root} [data-graph]{height:100px;overflow:hidden}
  </style><main><div data-chatgpt-conversation-selection-target="history-eval">
    <div id="older">${indicator}</div><div id="rows">${rows.slice(8).join("")}</div>
    <div>${indicator}</div></div></main>`);
  await page.evaluate(({ older, stalled, diagrams, indicator }) => {
    const main = document.querySelector("main");
    const log = window.captureLog = {};
    window.resetLog = () => {
      Object.assign(log, { opened: [], restored: [], icons: [], redrawn: 0, windows: [] });
    };
    window.resetLog();
    function showSource(slot, i) {
      slot.innerHTML = '<div><div data-code-block data-language="mermaid"><button aria-label="プレビュー"></button>' +
        '<div data-code-block-source><code></code></div></div></div>';
      slot.querySelector("code").textContent = diagrams[i];
    }
    function preview(slot, i) {
      slot.innerHTML = `<div data-chatgpt-mermaid-preview>${indicator}<button id="figure-${i}" style="opacity:0"
        aria-label="図のオプション" aria-haspopup="menu"></button></div>`;
      const button = slot.querySelector("button");
      button.onpointerdown = () => {
        const menu = document.createElement("div");
        menu.id = "menu-" + i;
        menu.setAttribute("role", "menu");
        menu.setAttribute("aria-labelledby", button.id);
        button.setAttribute("aria-controls", menu.id);
        menu.innerHTML = '<div role="menuitem">ソースコードを表示</div>';
        document.body.append(menu);
        menu.firstElementChild.onclick = () => {
          log.opened.push(i);
          menu.remove();
          showSource(slot, i);
          slot.querySelector("button").onclick = () => {
            log.restored.push(i);
            preview(slot, i);
          };
        };
      };
    }

    function render() {
      const top = main.scrollTop;
      const height = main.clientHeight;
      const ids = [];
      for (const row of main.querySelectorAll("section")) {
        const visible = row.offsetTop + row.offsetHeight >= top - height && row.offsetTop <= top + 2 * height;
        row.style.visibility = visible ? "visible" : "hidden";
        if (visible) ids.push(row.dataset.messageId);
      }
      log.windows.push(ids);
      const icons = main.querySelectorAll("a img");
      if (icons[0].checkVisibility({ visibilityProperty: true })) {
        const opacity = log.icons.length % 2;
        for (const icon of icons) icon.style.opacity = String(opacity);
        log.icons.push(opacity);
      }
      for (const slot of main.querySelectorAll("[data-graph]")) {
        const i = Number(slot.dataset.graph);
        const near = slot.offsetTop >= top - 100 && slot.offsetTop < top + height;
        const mode = i === 6 ? "source" : i === 0 || near ? "preview" : "raw";
        if (slot.dataset.mode === mode) continue;
        if (slot.dataset.mode) log.redrawn++;
        slot.dataset.mode = mode;
        if (mode === "source") showSource(slot, i);
        else if (mode === "preview") preview(slot, i);
        else {
          slot.innerHTML = "<div></div>";
          slot.firstElementChild.dataset.markdownCopyText = "```mermaid\n" + diagrams[i] + "\n```";
        }
      }
    }
    main.scrollTop = main.scrollHeight;
    render();
    main.addEventListener("scroll", render);
    main.addEventListener("scroll", function loadOlder() {
      if (main.scrollTop || stalled) return;
      main.removeEventListener("scroll", loadOlder);
      // 先頭判定の 1.2 秒を過ぎても履歴表示が残り、aria-busy は付かない。
      setTimeout(() => {
        document.getElementById("older").remove();
        document.getElementById("rows").insertAdjacentHTML("afterbegin", older);
        render();
      }, 1600);
    });
  }, { older: rows.slice(0, 8).join(""), stalled, diagrams, indicator });
}

export async function verifyChatGPTHistory({ page, open, fileNames, checkDownload }) {
  const { rows, body, reference } = historyFixture();
  const order = "u1 a1 u2 a2 u3 a3 u4 a4 u5 u6 a6 u7 a7 u8 a8 u9 a9".split(" ");
  const pairs = ids => ids.slice(1).map((id, i) => ids[i] + "/" + id);
  await loadHistory(page, rows, false);
  const main = page.locator("main");
  const position = () => main.evaluate(root => {
    const top = root.scrollTop;
    const row = [...root.querySelectorAll("section")].find(el => el.offsetTop + el.offsetHeight > top);
    return { id: row.dataset.messageId, offset: row.offsetTop - top, end: top + root.clientHeight === root.scrollHeight };
  });
  for (const start of ["末尾", "最初の回答の途中"]) {
    if (start !== "末尾") await main.evaluate(root => { root.scrollTop = root.querySelector('[data-message-id=a1]').offsetTop + 120; });
    const before = await position();
    if (start === "末尾") assert.equal(before.end, true);
    else assert.deepEqual(before, { id: "a1", offset: -120, end: false });
    const popup = await open();
    for (const action of ["copy", "save"]) {
      const count = (await fileNames()).length;
      await page.evaluate(() => window.resetLog());
      await popup.click(action);
      await popup.state("success", 12000);
      assert.equal(await popup.evaluate("document.getElementById('restore').hidden"), true);
      assert.deepEqual(await position(), before);
      const log = await page.evaluate(() => window.captureLog);
      // 一画面では全発言がそろわず、走査全体で 16 組すべての隣接関係が見えること。
      assert.ok(log.windows.every(ids => ids.length < order.length));
      assert.deepEqual(new Set(log.windows.flatMap(pairs)), new Set(pairs(order)));
      assert.ok(log.redrawn > 0);
      assert.deepEqual(log.icons.slice(0, 3), [0, 1, 0]);
      assert.ok(log.opened.includes(0) && !log.opened.includes(6));
      assert.deepEqual(log.restored, log.opened);
      assert.equal(await page.locator('[role=menu]').count(), 0);
      const status = await popup.evaluate("document.getElementById('statusDetail').textContent");
      if (action === "copy") {
        assert.equal(status, "全 17 件をクリップボードにコピーしました。");
        assert.deepEqual(await popup.evaluate("copies"), [body]);
      } else {
        const markdown = await checkDownload(count + 1, "chatgpt-conversation", "ChatGPT", source, body);
        const result = evaluateExport(markdown, { ...reference, status });
        assert.deepEqual(result.failures, []);
        assert.equal(result.metrics.reduce((n, m) => n + m.links, 0), 50);
        assert.equal(result.metrics.reduce((n, m) => n + m.references, 0), 1);
        assert.deepEqual(result.metrics.filter(m => m.mermaid).map(m => m.mermaid), [2, 1, 2, 2]);
      }
    }
    await popup.close();
    console.log(`OK ChatGPT ${start}から2回、17発言・隣接16組・図7枚・出典50件・添付名1件と位置復元`);
  }

  await loadHistory(page, rows, true);
  const before = await position();
  const count = (await fileNames()).length;
  const stalled = await open();
  await stalled.click("save");
  await stalled.state("warning", 10000);
  assert.match(await stalled.text(), /9 件取得/);
  assert.match(await stalled.text(), /読み込みが止まりました/);
  assert.equal((await fileNames()).length, count);
  assert.deepEqual(await position(), before);
  await stalled.close();
  console.log("OK ChatGPT 履歴が停止した場合は末尾9件で全件成功にせず、保存前に警告");
}
