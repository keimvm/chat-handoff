import assert from "node:assert/strict";
import { evaluateExport } from "./eval-export.mjs";

// 実際の会話、識別子や署名付き URL を含まない模擬 DOM。
const gemini = "https://gemini.google.com/app/0123456789abcdef";
const claude = "https://claude.ai/chat/10000000-0000-4000-8000-000000000001";
const question = "## Conversation\n\n### User\n\n質問\n\n";
const answer = "### Assistant\n\n回答\n";
const file = "Referenced Attachments:\n- File: 資料.pdf\n\n";
const artifact = "\nReferenced Attachments:\n- Artifact: 図案\n  - Caption: 初版\n";
const link = '<a href="https://example.invalid/source">出典</a>';
const draft = '<div contenteditable="true">private-marker</div>';
const geminiPair = `
  <div class="conversation-container" id="a000000000000001">
    <user-query><div class="query-text"><span class="cdk-visually-hidden">private-marker</span><p>質問</p></div>
      <div class="file-preview-container"><a href="https://example.invalid/private-marker">資料.pdf</a></div>
    </user-query>
    <model-response>
      <div class="old-response"><message-content>private-marker</message-content></div>
      <div class="presented-response-container" data-message-id="a1">
        <thinking-overlay>private-marker</thinking-overlay>
        <structured-content-container class="model-response-text">
          <message-content><p>回答</p>
            <file-preview><a href="https://example.invalid/private-marker">https://example.invalid/private-marker</a></file-preview>
          </message-content>
        </structured-content-container>
        <div data-test-id="canvas-card" title="図案"><span class="artifact-description">初版</span><pre>private-marker</pre></div>
      </div>
    </model-response>
  </div>`;
const claudeRows = `
  <div data-testid="transcript-row" data-index="0">
    <div role="article" aria-posinset="1" aria-setsize="2">
      <div data-turn-key="turn-u"><div data-testid="user-message">質問</div></div>
      <div data-testid="file-thumbnail"><h3>資料.pdf</h3><button>private-marker</button></div>
    </div>
  </div>
  <div data-testid="transcript-row" data-index="1">
    <div role="article" aria-posinset="2" aria-setsize="2">
      <div data-testid="assistant-message" data-is-streaming="false" data-turn-key="turn-a">
        <h3 class="sr-only">private-marker</h3>
        <div data-testid="thinking-block"><div class="prose">private-marker</div></div>
        <div class="prose"><div class="standard-markdown"><p>回答</p></div></div>
        <button data-testid="artifact-block"><span data-testid="artifact-title">図案</span>
          <span data-testid="artifact-description">初版</span><code>private-marker</code></button>
      </div>
    </div>
  </div>`;

// 停止したターンには、回答がないものと、途中経過だけが複数残るものがある。
const chatgptUnit = (key, role, id, text) => `<div data-chatgpt-search-unit-key="${key}:${role}"
  ${id ? `data-chatgpt-search-message-ids="${id}"` : ""}><h4 class="sr-only">private-marker</h4>
  <div ${role === "user" ? 'data-user-message-bubble="true"' : 'data-markdown-text-style="assistant-message"'}>${text}</div></div>`;
const chatgptTurn = (key, state, units) => `<div data-virtualized-turn><div data-turn-key="${key}">
  <div data-talvt-turn-state="${state}">${units}</div></div></div>`;
const chatgptStopped = `<main><div data-app-action-timeline-scroll role="region">
  <div data-chatgpt-conversation-selection-target="current">` +
  chatgptTurn("t1", "cancelled", chatgptUnit("t1:0", "user", "u1", "質問 1")) +
  chatgptTurn("t2", "cancelled", chatgptUnit("t2:0", "user", "u2", "質問 2") +
    chatgptUnit("t2:1", "assistant", "a2", "途中 1") + chatgptUnit("t2:3", "assistant", "a3", "途中 2")) +
  chatgptTurn("fallback-turn-2", "cancelled", chatgptUnit("fallback-turn-2:0", "user", "u3", "質問 3") +
    chatgptUnit("fallback-turn-2:1", "assistant", "", "途中 3") + chatgptUnit("fallback-turn-2:3", "assistant", "", "途中 4")) +
  chatgptTurn("t4", "complete", chatgptUnit("t4:0", "user", "u4", "質問 4") + chatgptUnit("t4:2", "assistant", "a4", "回答 4")) +
  "</div></div></main>";

// 発言数だけでは検出できない、長い回答の途中の欠落・見出しと表の連結を検査する。
const chapters = Array.from({ length: 10 }, (_, i) => ({
  title: `${i + 1}. 観察記録`, level: i % 6 + 1, text: `地点${i + 1}の記録。` + "晴れの日に観察した。".repeat(65)
}));
const observations = {
  service: "ChatGPT", name: "長い1回答・10章と6表・通常リンクと添付", url: "https://chatgpt.com/c/observations",
  html: `<main style="height:560px;overflow:auto">
    <section data-turn="user" data-message-id="u"><p>質問</p><button data-testid="file-attachment">資料.pdf</button></section>
    <section data-turn="assistant" data-message-id="a"><div class="markdown"><span>観察の概要</span>` +
    chapters.map(({ title, level, text }, i) =>
      `<h${level}>${title}</h${level}><p>${text}</p>` + (i >= 6 ? "" :
        `<h3>観測値 ${i + 1}</h3><table><tr><th>地点</th><th>個数</th></tr><tr><td>東</td><td>${i}</td></tr></table>`)).join("") +
    `<p>${link}と<a href="https://example.invalid/end">末尾</a></p></div></section>
    <button>private-marker</button></main>`,
  expected: question + file + "### Assistant\n\n観察の概要\n\n" +
    chapters.map(({ title, text }, i) => `${title}\n\n${text}\n\n` + (i >= 6 ? "" :
      `観測値 ${i + 1}\n\n| 地点 | 個数 |\n| --- | --- |\n| 東 | ${i} |\n\n`)).join("") +
    "[出典](https://example.invalid/source)と[末尾](https://example.invalid/end)\n",
  turns: [
    { role: "User", windows: ["質問"], attachments: ["- File: 資料.pdf"] },
    {
      role: "Assistant",
      windows: ["観察の概要" + chapters.map(({ title, text }, i) =>
        title + text + (i < 6 ? `観測値 ${i + 1} 地点 個数 東 ${i}` : "")).join("") + "出典と末尾"],
      headings: chapters.flatMap(({ title }, i) => i < 6 ? [title, `観測値 ${i + 1}`] : [title]),
      tables: Array(6).fill([2, 2]),
      links: ["https://example.invalid/source", "https://example.invalid/end"]
    }
  ]
};

const cases = [
  {
    service: "ChatGPT", name: "通常・質問と回答が同じ枠にある画面", url: "https://chatgpt.com/c/current",
    html: `<main><div data-app-action-timeline-scroll role="presentation"><section data-turn="user">private-marker</section></div>
      <div data-app-action-timeline-scroll role="region"><div data-chatgpt-conversation-selection-target="current">
      <div data-turn-key="pair">
        <div data-content-search-unit-key="fallback-turn-0:0:user" data-chatgpt-search-message-ids="u1">
          <div data-user-message-bubble="true">質問</div><button>private-marker</button>
        </div>
        <div data-content-search-unit-key="fallback-turn-0:1:assistant" data-chatgpt-search-message-ids="a1 a1">
          <div data-response-body><div data-dil-response>回答</div></div>
          <div data-writing-block><span data-testid="writing-block-header-surface">図案</span>
            <div class="artifact-description">初版</div><div class="markdown">private-marker</div></div>
        </div>
      </div>
    </div></div>${draft}</main>`,
    expected: question + answer + artifact
  },
  observations,
  {
    service: "ChatGPT", name: "プロジェクト・発言ごとに分かれた画面", url: "https://chatgpt.com/g/g-p-project/c/selected",
    html: `<main><section data-turn="user" aria-posinset="1" aria-setsize="2">
        <div data-message-author-role="user" data-message-id="u"><div class="whitespace-pre-wrap">質問</div></div>
        <a data-testid="file-attachment" href="https://example.invalid/private-marker">資料.pdf</a>
      </section>
      <section data-turn="assistant" aria-posinset="2" aria-setsize="2">
        <div hidden data-message-author-role="assistant">private-marker</div>
        <div data-message-author-role="assistant" data-message-id="a"><div class="markdown"><p>回答${link}</p></div></div>
        <div class="markdown">private-marker</div><div class="avatar"><img alt="private-marker"></div>
        <div data-testid="message-actions">private-marker</div>
      </section><aside><section data-turn="user">private-marker</section></aside></main>`,
    expected: question + file + "### Assistant\n\n回答[出典](https://example.invalid/source)\n"
  },
  {
    service: "ChatGPT", name: "停止したターンに回答がない・途中経過だけが残る画面", url: "https://chatgpt.com/c/current",
    html: chatgptStopped,
    expected: "## Conversation\n\n" + [
      ["User", "質問 1"], ["User", "質問 2"], ["Assistant", "途中 1"], ["Assistant", "途中 2"], ["User", "質問 3"],
      ["Assistant", "途中 3"], ["Assistant", "途中 4"], ["User", "質問 4"], ["Assistant", "回答 4"]
    ].map(([role, text]) => `### ${role}\n\n${text}\n`).join("\n")
  },
  {
    service: "ChatGPT", name: "一つの枠に回答が複数ある発言ごとの画面", url: "https://chatgpt.com/c/current",
    html: `<main><section data-turn="user" data-turn-id="t1"><div data-message-author-role="user" data-message-id="u">
        <div class="whitespace-pre-wrap">質問</div></div></section>
      <section data-turn="assistant" data-turn-id="t2">
        <div data-message-author-role="assistant" data-message-id="a1"><div class="markdown"><p>途中</p></div></div>
        <button>private-marker</button>
        <div data-message-author-role="assistant" data-message-id="a2"><div class="markdown"><p>回答</p></div></div>
      </section></main>`,
    expected: question + "### Assistant\n\n途中\n\n回答\n"
  },
  {
    service: "Gemini", name: "通常・表示中の回答と Canvas", url: gemini,
    html: `<main><infinite-scroller class="chat-history">${geminiPair}</infinite-scroller>${draft}</main>`,
    expected: question + file + answer + "\nReferenced Attachments:\n- File: file\n- Artifact: 図案\n  - Caption: 初版\n"
  },
  {
    service: "Gemini", name: "ノートブック・複数アカウント", url: "https://gemini.google.com/u/2/app/1123456789abcdef",
    html: `<main><section data-test-id="notebook-sources"><user-query>private-marker</user-query></section>
      <div id="chat-history">
        <user-query aria-posinset="1" aria-setsize="2"><div class="file-preview-container"></div><div class="query-text">質問</div></user-query>
        <model-response aria-posinset="2" aria-setsize="2"><message-content>回答</message-content>
          <sources-list>private-marker</sources-list></model-response>
      </div><aside>private-marker</aside></main>`,
    expected: question + answer
  },
  {
    service: "Gemini", name: "読み上げ用の見出しがある質問", url: gemini,
    html: `<main><div id="chat-history"><user-query><div class="query-text">
        <h5 class="cdk-visually-hidden">private-marker</h5>
        <p class="query-text-line" aria-hidden="true">質問</p>
        <p class="query-text-line" aria-hidden="true" style="display:none">private-marker</p>
        <span aria-hidden="true">private-marker</span>
      </div></user-query>
      <model-response><message-content>回答<p aria-hidden="true">private-marker</p></message-content></model-response>
    </div></main>`, warning: true, expected: question + answer
  },
  {
    service: "Claude", name: "会話と空のスクロールパネルが並ぶ画面", url: claude,
    html: `<main><div data-testid="pane-scroller">private-marker</div></main>
      <main><div data-autoscroll-container><div role="feed">${claudeRows}</div></div></main>`,
    expected: question + file + answer + artifact
  },
  {
    service: "Claude", name: "通常・旧形式", url: claude,
    html: `<main><div data-test-render-count="1"><div data-testid="user-message">質問</div>
      <img alt="サンプル" title="写真" src="https://example.invalid/private-marker"></div>
      <div data-test-render-count="2"><div class="font-claude-response"><div class="font-claude-response-body">
        <p>回答</p><pre><code class="language-js">foo();</code></pre></div></div></div>${draft}</main>`,
    warning: true, expected: question + "Referenced Attachments:\n- Image: 写真\n  - Alt text: サンプル\n\n" +
      answer + "\n```js\nfoo();\n```\n"
  },
  {
    service: "Claude", name: "プロジェクト・選択中のスレッドと Artifacts", url: claude.slice(0, -1) + "2",
    html: `<main><div data-testid="project-knowledge">private-marker</div>
      <div role="feed" data-thread-id="other"><div data-testid="user-message">private-marker</div></div>
      <div role="feed" data-active="true" data-thread-id="selected">${claudeRows}</div>
      <div data-testid="artifact-panel">private-marker</div></main>`,
    expected: question + file + answer + artifact
  }
];

export async function verifyProviders({ page, open, checkDownload, fileNames }) {
  await verifyChatGPTCapture(page, open);
  async function fixture(url, html, title = "") {
    await page.goto(url + "?key=private-marker");
    await page.setContent(`<meta charset="utf-8"><title>${title}</title>` + html);
    return open();
  }
  for (const { service, name, url, html, warning, expected, turns } of cases) {
    const popup = await fixture(url, html, name + " - " + (service === "Gemini" ? "Google Gemini" : service));
    await popup.state("ready");
    assert.equal(await popup.evaluate("document.getElementById('service').textContent"), service);
    if (service !== "ChatGPT") {
      assert.equal(await popup.evaluate("document.getElementById('save').innerText"), "会話と画像を ZIP で保存\n画像がない場合は .md");
    }
    for (const action of ["copy", "save"]) {
      const before = (await fileNames()).length;
      await popup.click(action);
      if (warning) {
        await popup.state("warning");
        assert.equal((await fileNames()).length, before);
        if (action === "copy") assert.deepEqual(await popup.evaluate("copies"), []);
        await popup.click("partial");
      }
      await popup.state("success");
      assert.deepEqual(await popup.evaluate("copies"), [expected]);
      if (action === "save") {
        const markdown = await checkDownload(before + 1, name, service, url, expected);
        if (turns) {
          const status = await popup.evaluate("document.getElementById('statusDetail').textContent");
          const result = evaluateExport(markdown, { source: url, status, turns });
          assert.deepEqual(result.failures, []);
        }
      }
    }
    await popup.close();
    console.log("OK", service, name);
  }

  for (const [url, html, reason] of [
    [cases[0].url, cases[0].html.replace('target="current"', 'target="other"'), /切り替わりました/],
    [cases[0].url, cases[0].html.replace('<main>', '<main data-gpt-id="g-custom">'), /特定できません/],
    [gemini, `<main data-gem-id="custom">${geminiPair}</main>`, /特定できません/],
    [gemini, `<main><model-response><response-container>回答1</response-container>
      <response-container>回答2</response-container></model-response></main>`, /特定できません/],
    [gemini, `<main>${geminiPair}<button aria-label="Stop response"></button></main>`, /生成中/],
    [claude, `<main><div role="feed">${claudeRows}</div><div role="feed">${claudeRows}</div></main>`, /特定できません/],
    [claude, `<main><div data-thread-id="one">${claudeRows}</div><div data-thread-id="two">${claudeRows}</div></main>`, /特定できません/],
    [claude, `<main>${claudeRows.replace('data-is-streaming="false"', 'data-is-streaming="true"')}</main>`, /生成中/]
  ]) {
    const popup = await fixture(url, html);
    await popup.state("error");
    assert.match(await popup.text(), reason);
    assert.equal(await popup.evaluate("document.getElementById('actions').hidden"), true);
    await popup.close();
  }
  console.log("OK 会話 ID の相違・専用 AI・生成中・複数の対象候補を除外");

  for (const [url, html, selector, attribute] of [
    // ID のない発言を加え、照合できない警告状態にする。
    [cases[0].url, cases[0].html.replace("</div>\n    </div></div>", '</div><div data-content-search-unit-key="fallback-turn-1:0:user">' +
      '<div data-user-message-bubble="true">追加の質問</div></div>\n    </div></div>'),
      "[data-content-search-unit-key$=':assistant']", "data-chatgpt-search-message-ids"],
    // 回答が複数あるターンでは、そのうちの一つだけが変わっても検出する。
    ["https://chatgpt.com/c/current", chatgptStopped.replace("</div></div></main>",
      '<div data-chatgpt-search-unit-key="fallback-turn-4:0:user"><div data-user-message-bubble="true">追加の質問</div></div></div></div></main>'),
      "[data-chatgpt-search-message-ids=a3]", "data-chatgpt-search-message-ids"],
    [gemini, `<main>${geminiPair}<user-query><div class="query-text">追加の質問</div></user-query></main>`,
      ".presented-response-container", "data-message-id"],
    [claude, `<main>${claudeRows.replaceAll('aria-setsize="2"', "")}` +
      '<div data-testid="transcript-row"><div data-testid="user-message">追加の質問</div></div></main>',
      "[data-testid=assistant-message]", "data-turn-key"]
  ]) {
    const switched = await fixture(url, html);
    await switched.click("copy");
    await switched.state("warning");
    await page.locator(selector).evaluate((selected, key) => {
      selected.setAttribute(key, "regenerated");
      selected.textContent = "回答の再生成";
    }, attribute);
    await switched.click("partial");
    await switched.state("error");
    assert.deepEqual(await switched.evaluate("copies"), []);
    assert.match(await switched.text(), /切り替わりました/);
    await switched.close();
  }
  console.log("OK 3 サービスで警告表示中の回答変更を検出");

  const threads = await fixture(claude, `<main><div role="feed" data-active="true" data-thread-id="one">${claudeRows}</div>
    <div role="feed" data-thread-id="two"><div data-testid="assistant-message" data-is-streaming="true">private-marker</div></div></main>`);
  await threads.state("ready");
  await threads.click("copy");
  await threads.state("success");
  assert.deepEqual(await threads.evaluate("copies"), [question + file + answer + artifact]);
  await page.evaluate(() => { document.querySelector("[data-active]").dataset.threadId = "three"; });
  await threads.click("copy");
  await threads.state("error");
  assert.deepEqual(await threads.evaluate("copies"), [question + file + answer + artifact]);
  await threads.close();
  console.log("OK 別スレッドの生成状態を分離し、Claude のスレッド変更を検出");

  for (const url of [gemini, claude]) {
    await page.goto(url);
    await page.setContent(`<style>main{height:240px;overflow:auto;overflow-anchor:none}
      user-query,model-response{display:block;height:60px}</style><main></main>`);
    await page.evaluate(isGemini => {
      const root = document.querySelector("main");
      if (isGemini) {
        root.id = "chat-history";
        const pair = i => `<div class="conversation-container" id="${String(i).padStart(16, "0")}">
          <user-query><div class="query-text">質問</div>
            ${i === 1 ? '<file-preview><span class="file-name">資料.pdf</span></file-preview>' : ""}
          </user-query>
          <model-response><message-content>回答 ${i}</message-content></model-response></div>`;
        root.innerHTML = Array.from({ length: 10 }, (_, i) => pair(i + 2)).join("");
        function loadOlder() {
          if (root.scrollTop !== 0) return;
          root.removeEventListener("scroll", loadOlder);
          root.setAttribute("aria-busy", "true");
          setTimeout(() => {
            root.insertAdjacentHTML("afterbegin", pair(0) + pair(1));
            root.removeAttribute("aria-busy");
          }, 150);
        }
        root.addEventListener("scroll", loadOlder);
      } else {
        root.setAttribute("role", "feed");
        root.innerHTML = '<section style="height:1440px;position:relative"></section>';
        function render() {
          const first = Math.floor(root.scrollTop / 60);
          root.firstElementChild.innerHTML = Array.from({ length: Math.min(5, 24 - first) }, (_, index) => {
            const i = first + index;
            return `<div data-testid="transcript-row" data-index="${index}" style="position:absolute;top:${i * 60}px;height:60px">
              <div data-turn-key="id-${i}" data-testid="${i % 2 ? "assistant" : "user"}-message">
                ${i % 2 ? "回答 " + Math.floor(i / 2) : "質問"}
              </div>${i === 2 ? '<div data-testid="file-thumbnail"><h3>資料.pdf</h3></div>' : ""}</div>`;
          }).join("");
        }
        root.addEventListener("scroll", render);
        render();
      }
      root.scrollTop = 367;
    }, url === gemini);
    const popup = await open();
    await popup.state("ready");
    await popup.click("copy");
    // 上端で追加読み込みが止まり、末尾まで重なって観測できたので警告なしで全件扱いになる。
    await popup.state("success");
    assert.match(await popup.text(), /全 24 件/);
    assert.equal(await page.locator("main").evaluate(el => el.scrollTop), url === gemini ? 607 : 367);
    const expected = "## Conversation\n\n" + Array.from({ length: 12 }, (_, i) =>
      `### User\n\n質問\n\n${i === 1 ? file : ""}### Assistant\n\n回答 ${i}\n`).join("\n");
    assert.deepEqual(await popup.evaluate("copies"), [expected]);
    await popup.close();
    console.log("OK", url === gemini ? "Gemini 遅延読み込み" : "Claude 仮想リスト", "での再送・添付・発言順・位置復元");
  }

  await page.goto("https://chatgpt.com/c/from-bottom");
  await page.setContent(`<style>main{height:240px;overflow:auto}
    section{display:block;height:80px}</style><main></main>`);
  await page.evaluate(() => {
    const root = document.querySelector("main");
    const turn = i => `<section data-turn="${i % 2 ? "assistant" : "user"}" data-testid="conversation-turn-${i}">
      <div data-message-author-role="${i % 2 ? "assistant" : "user"}" data-message-id="m-${i}">
        <div class="${i % 2 ? "markdown" : "whitespace-pre-wrap"}">${i % 2 ? "回答 " + i : "質問 " + i}</div>
      </div></section>`;
    root.innerHTML = Array.from({ length: 12 }, (_, i) => turn(i + 8)).join("");
    let expanded = 0;
    let olderStage = 0;
    let loadingOlder = false;
    const expandTargets = [...root.querySelectorAll("section")].slice(0, 6);
    root.scrollTop = root.scrollHeight - root.clientHeight;
    root.addEventListener("scroll", () => {
      // 上方向スクロール中の高さ展開による scrollTop 押し戻しを模擬する。
      if (expanded < expandTargets.length && root.scrollTop > 0) {
        const el = expandTargets[expandTargets.length - 1 - expanded++];
        el.style.height = "320px";
        root.scrollTop += 240;
      }
      // aria-busy なしで上端到達後に過去発言を 2 段階に分けて遅延追加する。
      if (root.scrollTop !== 0 || olderStage >= 2 || loadingOlder) return;
      loadingOlder = true;
      setTimeout(() => {
        const start = olderStage === 0 ? 4 : 0;
        const batch = Array.from({ length: 4 }, (_, i) => turn(start + i)).join("");
        const beforeHeight = root.scrollHeight;
        root.insertAdjacentHTML("afterbegin", batch);
        if (olderStage === 0) root.scrollTop += root.scrollHeight - beforeHeight;
        olderStage++;
        loadingOlder = false;
      }, 150);
    });
  });
  const chatgptBottom = await open();
  await chatgptBottom.state("ready");
  await chatgptBottom.click("copy");
  await chatgptBottom.state("success");
  assert.match(await chatgptBottom.text(), /全 20 件/);
  const chatgptExpected = "## Conversation\n\n" + Array.from({ length: 20 }, (_, i) =>
    `### ${i % 2 ? "Assistant" : "User"}\n\n${i % 2 ? "回答 " + i : "質問 " + i}\n`).join("\n");
  assert.deepEqual(await chatgptBottom.evaluate("copies"), [chatgptExpected]);
  await chatgptBottom.close();
  console.log("OK ChatGPT 下からの読み込み（高さ展開・aria-busy なしの遅延追加）");
}

async function verifyChatGPTCapture(page, open) {
  await page.goto("https://chatgpt.com/c/history");
  await page.setContent(`<style>main{height:240px;overflow:auto;overflow-anchor:none}section{height:200px}</style>
    <main><div data-chatgpt-conversation-selection-target="history">
      <div id="history"><div role="status"><span data-loading-indicator>読み込み中</span></div></div>
      <div id="turns">
        <section data-turn="user" data-message-id="u2">
          <div><span><button aria-busy="false" aria-label="資料.pdf"></button>
            <span><span>資料.pdf</span><span>ドキュメント</span></span></span>
            <button aria-busy="false" aria-label="private-marker"></button><span><span>別の操作</span></span></div>
          <div data-content-search-unit-key="t:0:user"><div data-user-message-bubble>質問</div></div>
        </section>
        <section data-turn="assistant" data-message-id="a2"><div class="markdown">
          <p>回答<a data-testid="chatgpt-citation" href="https://example.invalid/source"><img style="opacity:0" alt="private-marker">出典</a></p>
          <img alt="写真"><div role="status"><i data-loading-indicator></i></div>
        </div></section>
      </div>
    </div></main>`);
  await page.evaluate(() => {
    const root = document.querySelector("main");
    root.scrollTop = root.scrollHeight;
    root.addEventListener("scroll", function earlier() {
      if (root.scrollTop !== 0) return;
      root.removeEventListener("scroll", earlier);
      document.querySelector("a img").style.opacity = "1";
      // 既定の上端待機時間より遅い。aria-busy は付かず、履歴用の表示だけが残る。
      setTimeout(() => {
        document.getElementById("history").remove();
        document.getElementById("turns").insertAdjacentHTML("afterbegin",
          '<section data-turn="user" data-message-id="u1">先頭の質問</section>');
      }, 1500);
    });
  });
  const history = await open();
  await history.click("copy");
  await history.state("success");
  assert.deepEqual(await history.evaluate("copies"), [
    "## Conversation\n\n### User\n\n先頭の質問\n\n### User\n\n質問\n\n" + file +
    "### Assistant\n\n回答[出典](https://example.invalid/source)\n\nReferenced Attachments:\n- Image: image\n  - Alt text: 写真\n"
  ]);
  assert.equal(await page.locator("main").evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop), 0);
  await history.close();
  console.log("OK ChatGPT 履歴読み込み中の仮の上端・出典画像の遅延表示・添付名・末尾復元");

  await page.goto("https://chatgpt.com/c/diagrams");
  await page.setContent(`<main><section data-turn="user" data-message-id="u">質問</section>
    <section data-turn="assistant" data-message-id="a"><div class="markdown">
      <h3>手順</h3><div data-chatgpt-mermaid-preview><button type="button" style="opacity:0" id="figure" aria-label="図のオプション" aria-haspopup="menu"></button></div>
      <p>次の図</p><div data-markdown-copy-text="&#96;&#96;&#96;mermaid&#10;graph TD&#10;B--&gt;C&#10;&#96;&#96;&#96;"></div>
      <div data-code-block data-language="mermaid"><div data-code-block-source><code>graph TD\nC--&gt;D</code></div></div>
    </div></section></main>`);
  await page.evaluate(() => {
    const button = document.getElementById("figure");
    const preview = button.parentElement;
    button.onpointerdown = () => {
      const menu = document.createElement("div");
      menu.id = "options";
      menu.setAttribute("role", "menu");
      menu.setAttribute("aria-labelledby", button.id);
      button.setAttribute("aria-controls", menu.id);
      menu.innerHTML = '<div role="menuitem">画像をダウンロード</div><div role="menuitem">ソースコードを表示</div>';
      document.body.append(menu);
      menu.firstElementChild.onclick = () => { document.body.dataset.unexpected = "true"; };
      menu.lastElementChild.onclick = () => {
        menu.remove();
        const wrapper = document.createElement("div");
        wrapper.innerHTML = '<div data-code-block data-language="mermaid"><button aria-label="プレビュー"></button>' +
          '<div data-code-block-source><code>graph TD\n  A--&gt;B</code></div></div>';
        preview.replaceWith(wrapper);
        wrapper.querySelector("button").onclick = () => {
          wrapper.replaceWith(preview);
          document.body.dataset.restored = "true";
        };
      };
    };
  });
  const diagrams = await open();
  await diagrams.click("copy");
  await diagrams.state("success");
  const code = s => "```mermaid\ngraph TD\n" + s + "\n```";
  assert.deepEqual(await diagrams.evaluate("copies"), [
    question + "### Assistant\n\n手順\n\n" + code("  A-->B") + "\n\n次の図\n\n" +
    code("B-->C") + "\n\n" + code("C-->D") + "\n"
  ]);
  assert.deepEqual(await page.evaluate(() => ({ ...document.body.dataset })), { restored: "true" });
  await diagrams.close();
  // 表示方式だけの変化は許容しても、取得中に図の原文が変わったら書き出さない。
  await page.locator("#figure").evaluate(el => el.addEventListener("pointerdown", () => {
    document.querySelector("[data-code-block-source] code").textContent = "graph TD\nC-->E";
  }, { once: true }));
  const changed = await open();
  await changed.click("copy");
  await changed.state("error");
  assert.match(await changed.text(), /発言の内容や順序が一致しません/);
  assert.deepEqual(await changed.evaluate("copies"), []);
  await changed.close();
  await page.locator("[data-code-block-source] code").evaluate(el => { el.textContent = "graph TD\nC-->D"; });
  await page.locator("#figure").evaluate(el => el.remove());
  const missing = await open();
  await missing.click("copy");
  await missing.state("warning");
  assert.match(await missing.text(), /図のソースコード/);
  assert.deepEqual(await missing.evaluate("copies"), []);
  await missing.click("partial");
  await missing.state("success");
  assert.deepEqual(await missing.evaluate("copies"), [
    question + "### Assistant\n\n手順\n\n次の図\n\n" + code("B-->C") + "\n\n" + code("C-->D") + "\n"
  ]);
  await missing.close();
  console.log("OK ChatGPT 図の原文・メニューの選択と復元・取得できない場合の警告");
}
