// Playwright CLI 用。ビルドしたエンジンに架空の会話を渡し、出力直前の本文を照合する。
async (page) => {
  const tab = await page.context().newPage();
  try {
    await tab.setContent(`
      <style>
        main {height:600px; overflow:auto; overflow-anchor:none}
        section {position:relative}
        article {position:absolute; width:100%}
        .hidden {display:none}
      </style>
      <main><section></section></main><aside>別スレッド</aside><textarea>下書き</textarea>
    `);
    await tab.addScriptTag({ path: ".build/engine.js" });

    return await tab.evaluate(async () => {
      const { CaptureEngine, readContent, receiveBody, conversationExport } = ChatHandoff;
      const check = (ok, message) => { if (!ok) throw new Error(message); };
      function rejects(action, reason) {
        try { action(); } catch (error) {
          check(error.reason === reason, "想定外の失敗 " + error.reason);
          return;
        }
        throw new Error("拒否されなかった " + reason);
      }

      const root = document.querySelector("main");
      const list = root.querySelector("section");
      const results = [];
      function fixture(mode, count) {
        const target = { service: "ChatGPT", conversationId: "one", branchId: "A", generating: false };
        const control = new AbortController();
        const expected = Array.from({ length: count }, (_, i) => ({
          role: i % 2 ? "assistant" : "user",
          markdown: mode === "long" ? "長い発言🔎".repeat(5000) : i === 2 || i === 68 ? "同じ質問" : "発言 " + (i + 1)
        }));
        const tops = [0];
        for (let i = 0; i < count; i++) {
          const height = mode === "variable" ? [30, 85, 160, 700][i % 4] : 60;
          tops.push(tops[i] + height);
        }
        let offset = ["prepend", "delayed"].includes(mode) ? 4 : 0;
        const virtual = !offset && mode !== "static" && mode !== "long";
        let timer;
        let observations = 0;
        let paused = false;
        let visitedEnd = false;
        list.replaceChildren();
        list.style.height = tops[count] - tops[offset] + "px";
        root.scrollTop = tops[Math.floor(count / 2)] + 7;
        const start = root.scrollTop;

        function render() {
          if (root.scrollTop + root.clientHeight >= root.scrollHeight) visitedEnd = true;
          if (root.scrollTop === 0) {
            if (mode === "switch") target.conversationId = "other";
            if (mode === "branch") target.branchId = "B";
            if (mode === "generating") target.generating = true;
            if (mode === "delayed" && offset) {
              if (timer) return;
              root.setAttribute("aria-busy", "true");
              timer = setTimeout(() => {
                root.removeAttribute("aria-busy");
                offset = 0;
                list.style.height = tops[count] + "px";
                render();
              }, 400);
              return;
            }
            offset = 0;
            list.style.height = tops[count] + "px";
          }
          if (mode === "cancel" && root.scrollTop < start) control.abort();
          list.replaceChildren();
          for (let i = offset; i < count; i++) {
            if (mode === "gap" && i === 45) continue;
            if (mode === "lost-anchor" && visitedEnd && root.scrollTop === start && i === count / 2) continue;
            if (virtual && (tops[i + 1] <= root.scrollTop || tops[i] >= root.scrollTop + root.clientHeight)) continue;
            const row = document.createElement("article");
            row.style.top = tops[i] - tops[offset] + "px";
            row.style.height = tops[i + 1] - tops[i] + "px";
            if (mode === "long") row.style.cssText = "position:static; height:auto";
            row.dataset.id = "turn-" + i;
            row.dataset.role = expected[i].role;
            if (mode !== "unknown") {
              row.setAttribute("aria-posinset", i + 1);
              row.setAttribute("aria-setsize", count);
            }
            row.textContent = expected[i].markdown;
            list.append(row);
          }
          if (mode === "local-total") {
            for (const row of list.children) row.setAttribute("aria-setsize", list.childElementCount);
          }
        }
        root.onscroll = render;
        render();
        const engine = new CaptureEngine({
          target: () => target,
          scrollRoot: () => root,
          observe() {
            observations++;
            if (mode === "limit" && observations === 4) paused = true;
            const turns = Array.from(list.children, element => ({
              element, id: element.dataset.id, role: element.dataset.role,
              position: Number(element.getAttribute("aria-posinset")) || undefined,
              ...readContent(element)
            }));
            return {
              turns, total: Number(list.firstElementChild?.getAttribute("aria-setsize")) || undefined,
              atStart: root.scrollTop === 0 || mode === "static",
              atEnd: root.scrollTop + root.clientHeight >= root.scrollHeight || !virtual,
              loading: root.getAttribute("aria-busy") === "true" || paused || (mode === "timeout" && observations > 1)
            };
          }
        });
        const progress = [];
        const options = {
          signal: control.signal, timeoutMs: 20000, maxStalls: mode === "limit" ? 2 : 10,
          onProgress: count => progress.push(count)
        };
        return { engine, target, control, options, expected, start, progress,
          resume() { paused = false; },
          dispose() {
            root.onscroll = null;
            clearTimeout(timer);
            root.removeAttribute("aria-busy");
            control.abort();
          }
        };
      }

      async function read(engine, result, expected) {
        const { id } = result;
        rejects(() => engine.readChunk(id, 0), "invalid-transfer");
        if (result.state === "warning") rejects(() => engine.prepare(id), "confirmation-required");
        const header = engine.prepare(id, result.state === "warning" ? "accept-partial" : undefined);
        rejects(() => engine.verify(id), "invalid-transfer");
        rejects(() => engine.readChunk(id, 1), "invalid-transfer");
        const { body, partial } = await receiveBody(id, header, engine);
        check(body.length === header.length && partial === (result.state === "warning"), "出力範囲");
        const reference = ["## Conversation", ""];
        for (const { role, markdown } of expected) {
          reference.push(role === "user" ? "### User" : "### Assistant", "", markdown, "");
        }
        check(body === reference.join("\n"), "発言の順序・内容・重複");
        const file = conversationExport(body, "ChatGPT", "https://example.invalid/c/1?q=secret", new Date(0));
        check(file.endsWith(body) && file.includes("Source:") && !file.includes("secret"), "保存時のメタデータ");
      }

      for (const [mode, count, state] of [
        ["static", 120, "complete"], ["virtual", 120, "complete"], ["virtual", 1000, "complete"],
        ["gap", 120, "warning"], ["unknown", 120, "complete"], ["local-total", 120, "warning"],
        ["limit", 120, "warning"], ["prepend", 120, "complete"], ["delayed", 120, "complete"],
        ["switch", 120, "abort"], ["empty", 0, "abort"], ["variable", 48, "complete"],
        ["branch", 24, "abort"], ["generating", 24, "abort"], ["cancel", 24, "abort"]
      ]) {
        const f = fixture(mode, count);
        try {
          const started = performance.now();
          const result = await f.engine.capture(f.options);
          const ms = Math.round(performance.now() - started);
          check(result.state === state, mode + " 判定 " + JSON.stringify(result));
          const switched = mode === "switch" || mode === "branch";
          const restoredTop = ["prepend", "delayed"].includes(mode) ? f.start + 240 : f.start;
          check(root.scrollTop === (switched ? 0 : restoredTop), mode + " 位置復元 " + root.scrollTop);
          if (state === "abort") {
            const reason = { empty: "empty", generating: "generating", cancel: "cancelled" }[mode] ?? "target-changed";
            check(result.reason === reason && result.count === 0, mode + " 中止理由");
            rejects(() => f.engine.prepare(1, "accept-partial"), "unavailable");
          } else {
            const expected = mode === "gap" ? f.expected.filter((_, i) => i !== 45) :
              mode === "limit" ? f.expected.slice(45, 71) : f.expected;
            check(result.count === expected.length && f.progress.at(-1) === result.count, mode + " 実取得件数 " + result.count);
            check(result.restored && !JSON.stringify(result).includes("発言"), mode + " 結果情報");
            await read(f.engine, result, expected);
            if (mode === "limit") {
              f.resume();
              const retry = await f.engine.capture(f.options);
              check(retry.state === "complete" && retry.id !== result.id, "再試行");
              rejects(() => f.engine.verify(result.id), "unavailable");
              await read(f.engine, retry, f.expected);
            }
          }
          results.push({ mode, count, state, captured: result.count, ms });
        } finally {
          f.dispose();
        }
      }

      const warning = fixture("local-total", 16);
      const pending = await warning.engine.capture(warning.options);
      check(pending.state === "warning" && pending.reasons.includes("inconsistent-total"), "対象変更前の総数不一致");
      warning.target.threadId = "other";
      rejects(() => warning.engine.prepare(pending.id, "accept-partial"), "target-changed");
      warning.dispose();

      const closed = fixture("local-total", 16);
      const previous = await closed.engine.capture(closed.options);
      check(previous.state === "warning", "再試行前の警告");
      const again = await closed.engine.capture(closed.options);
      check(again.state === "warning" && again.reasons.includes("inconsistent-total") && previous.id !== again.id,
        "再試行時に警告を再判定");
      rejects(() => closed.engine.prepare(previous.id, "accept-partial"), "unavailable");
      rejects(() => closed.engine.prepare(again.id), "confirmation-required");
      closed.control.abort();
      rejects(() => closed.engine.prepare(again.id, "accept-partial"), "unavailable");
      closed.dispose();

      const interrupted = fixture("long", 2);
      const first = await interrupted.engine.capture(interrupted.options);
      check(first.state === "complete", "長文の全件判定");
      interrupted.engine.prepare(first.id);
      const part = interrupted.engine.readChunk(first.id, 0);
      check(!part.done, "分割転送の開始");
      interrupted.control.abort();
      rejects(() => interrupted.engine.readChunk(first.id, part.nextOffset), "unavailable");
      const restarted = await interrupted.engine.capture({ ...interrupted.options, signal: new AbortController().signal });
      await read(interrupted.engine, restarted, interrupted.expected);
      interrupted.target.branchId = "changed";
      rejects(() => interrupted.engine.verify(restarted.id), "target-changed");
      interrupted.dispose();

      const busy = fixture("timeout", 24);
      const running = busy.engine.capture({ ...busy.options, timeoutMs: 90 });
      check((await busy.engine.capture(busy.options)).reason === "busy", "並行取得の防止");
      const timedOut = await running;
      check(timedOut.state === "warning" && timedOut.reasons.includes("timeout") && root.scrollTop === busy.start,
        "時間制限到達時の警告と位置復元");
      busy.dispose();

      const initial = fixture("static", 10);
      initial.target.generating = true;
      check((await initial.engine.capture(initial.options)).reason === "generating" && !initial.progress.length,
        "生成中は取得しない");
      initial.dispose();

      const lost = fixture("lost-anchor", 24);
      const fallback = await lost.engine.capture(lost.options);
      check(fallback.state === "complete" && !fallback.restored && root.scrollTop === lost.start,
        "元の発言が再表示されない場合は記録したスクロール量に戻し、復元できなかったことを伝える");
      lost.engine.clear(fallback.id);
      lost.engine.clear(fallback.id);
      rejects(() => lost.engine.prepare(fallback.id), "unavailable");
      lost.dispose();

      list.innerHTML = `
        <div class="hidden"><div id="alternative">別回答</div></div>
        <div id="body">
          <p>本文<a href="https://example.invalid/source">出典</a></p>
          <ol><li>その一</li><li class="hidden">別回答</li><li>その二</li></ol>
          <ul><li>項目</li></ul><blockquote>引用</blockquote>
          <table><tr><th>列</th></tr><tr><td>a|b</td></tr><tr hidden><td>別回答</td></tr></table>
          <pre><code class="language-js">code();<button>コピー</button><span class="hidden">別回答</span></code></pre>
          <a href="https://example.invalid/signed"><img alt="図"></a>
          <a download href="https://example.invalid/signed">資料.pdf</a>
          <button id="artifact">別画面の本文</button><div contenteditable>下書き</div>
        </div>`;
      check(readContent(document.querySelector("#alternative")) === null, "祖先が非表示");
      const content = readContent(document.querySelector("#body"), {
        reference: el => el.id === "artifact" ? { kind: "artifact", name: "成果物" } : undefined
      });
      check(content.markdown === [
        "本文[出典](https://example.invalid/source)", "1. その一\n2. その二", "- 項目", "> 引用",
        "| 列 |\n| --- |\n| a\\|b |", "```js\ncode();\n```"
      ].join("\n\n"), "本文構造");
      check(JSON.stringify(content.attachments) === JSON.stringify([
        { kind: "image", name: "image", altText: "図" }, { kind: "file", name: "資料.pdf" },
        { kind: "artifact", name: "成果物" }
      ]), "添付と成果物");
      return results;
    });
  } finally {
    await tab.close();
  }
}
