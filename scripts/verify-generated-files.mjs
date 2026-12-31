import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { evaluateZip } from "./eval-export.mjs";
import { until } from "./popup-test.mjs";

const source = "https://chatgpt.com/c/synthetic";
const shared = "https://chatgpt.com/share/11111111-2222-3333-4444-555555555555";
const delivery = "https://test.oaiusercontent.com/files/00000000-1111-2222-3333-444444444444/raw";
const name = "変更 #1 (案).patch";
const card = (id, title = name) => `<span class="group/resource-card group/resource-row">
  <button type="button" aria-busy="false" aria-label="${title} をダウンロード" data-file="${id}"></button>
  <span><span>${title}</span><button aria-label="ファイルをダウンロード" data-file="duplicate"></button></span>
</span>`;
const previewCard = id => `<span class="group/resource-card">
  <button aria-busy="false" aria-label="Open report.pdf" data-file="preview"></button>
  <span><span>report.pdf</span><button aria-label="Download file" style="opacity:0"
    data-file="${id}" data-name="report.pdf"></button></span>
</span>`;
const dialogue = answer => `<main><section data-turn="user" data-message-id="u">質問</section>
  <section data-turn="assistant" data-message-id="a"><div data-response-body><p>回答</p>${answer}</div></section></main>`;

// 実サービスの 2 種類のボタンを再現する。ダウンロードリンクを発行するのはページ側だけ。
function installControls(delivery) {
  window.clicks = [];
  window.prevented = [];
  window.send = button => {
    const id = button.dataset.file;
    const inline = button.hasAttribute("data-generated-file-download");
    const link = inline ? button.previousElementSibling : document.body.appendChild(document.createElement("a"));
    link.download = button.dataset.name || button.getAttribute("aria-label").replace(/^Download | をダウンロード$/g, "");
    const data = id === "oversize" ? new Uint8Array(24 * 1024 * 1024 + 1) :
      id === "first" ? Uint8Array.from({ length: 48519 }, (_, i) => i % 256) :
      id === "empty" ? new Uint8Array() : new TextEncoder().encode(id);
    link.href = button.dataset.url || (id === "signed" ? delivery + "?sig=private-marker" :
      URL.createObjectURL(new Blob([data])));
    link.addEventListener("click", event => {
      window.prevented.push(event.defaultPrevented);
      // 失敗した試験であっても外部リンクに移動しない。
      event.preventDefault();
    }, { once: true });
    link.click();
    if (link.protocol === "blob:") URL.revokeObjectURL(link.href);
    if (!inline) link.remove();
    button.setAttribute("aria-busy", "false");
  };
  document.onclick = event => {
    const button = event.target.closest("button[data-file]");
    if (!button) return;
    window.clicks.push(button.dataset.file);
    button.setAttribute("aria-busy", "true");
    if (button.dataset.file === "delay") {
      window.pendingButton = button;
      return;
    }
    if (button.dataset.file === "expired") {
      setTimeout(() => button.setAttribute("aria-busy", "false"), 10);
      return;
    }
    setTimeout(() => window.send(button), 10);
  };
}

export async function verifyGeneratedFiles({ page, open, downloads }) {
  const original = new Set(await readdir(downloads));
  const requests = [];
  const remote = Buffer.from([0, 254, 13, 10, 128]);
  const noDownload = async () => assert.deepEqual(new Set(await readdir(downloads)), original);
  const record = async route => {
    const request = route.request();
    const headers = await request.allHeaders();
    requests.push([request.url(), request.method(), headers.referer, headers.cookie, request.postData()]);
    const cors = { "access-control-allow-origin": "https://chatgpt.com" };
    if (request.url().endsWith("?sig=redirect")) {
      return route.fulfill({ status: 302, headers: { ...cors, location: "https://example.invalid/private-marker" } });
    }
    return route.fulfill({ body: remote, headers: cors, contentType: "application/octet-stream" });
  };
  await page.route(/https:\/\/[^/]*(?:oaiusercontent|example\.invalid)/, record);
  let number = 0;
  async function fixture(html, url = source, setup) {
    await page.goto(url + "?s=private-marker");
    await page.setContent(`<title>生成物 ${++number}</title>${html}`);
    await page.evaluate(installControls, delivery);
    await setup?.();
    const popup = await open();
    await popup.state("ready");
    return popup;
  }
  async function download(extension = ".zip") {
    const file = await until(async () => (await readdir(downloads))
      .find(f => !original.has(f) && f.endsWith(extension)), "生成ファイルの保存結果がない");
    assert.ok(file.startsWith(`生成物 ${number}_`));
    original.add(file);
    // Chrome が保存先を確保した直後は 0 バイトの場合がある。
    const bytes = await until(async () => {
      const data = await readFile(join(downloads, file));
      return data.length && data;
    }, "保存ファイルが空のまま");
    const zip = extension === ".zip" ? unzipSync(bytes) : {};
    const markdown = new TextDecoder().decode(zip["conversation.md"] ?? bytes);
    assert.doesNotMatch(markdown, /private-marker|blob:|sandbox:|oaiusercontent|data:|\/workspace\//);
    await noDownload();
    return { bytes, zip, markdown };
  }

  const png = await readFile("icons/icon-48.png");
  let popup = await fixture(`<main><section data-turn="user" data-message-id="u"><p>質問</p>
    <button data-testid="file-attachment" data-file="upload">入力.pdf</button></section>
    <section data-turn="assistant" data-message-id="a"><div data-response-body>
      <div data-markdown-text-style="assistant-message"><p>回答</p><img alt="図" src="data:image/png;base64,${png.toString("base64")}"></div>
      ${card("first")}<div hidden>${card("hidden")}</div></div></section>
    <section data-turn="assistant" data-message-id="b"><div class="markdown">続き</div>${card("second")}</section></main>`);
  await popup.click("copy");
  await popup.state("success");
  const [copy] = await popup.evaluate("copies");
  assert.deepEqual(await page.evaluate(() => clicks), []);
  assert.equal(copy.split("- File: " + name).length, 3);
  assert.match(copy, /- File: 入力\.pdf/);
  assert.doesNotMatch(copy, /ダウンロード|files\/|images\/|private-marker/);
  await popup.click("save");
  await popup.state("success");
  assert.equal(await popup.evaluate("document.getElementById('statusLabel').innerText"),
    "ZIP の保存を開始（画像 1 枚・ファイル 2 件）");
  const mixed = await download();
  assert.deepEqual(await page.evaluate(() => [clicks, prevented]), [["first", "second"], [true, true]]);
  const duplicate = name.replace(".patch", "-2.patch");
  assert.deepEqual(Object.keys(mixed.zip).sort(), ["conversation.md", "images/001.png", "files/" + name, "files/" + duplicate].sort());
  assert.ok(Buffer.from(mixed.zip["files/" + name]).equals(Buffer.from(Array.from({ length: 48519 }, (_, i) => i % 256))));
  assert.equal(new TextDecoder().decode(mixed.zip["files/" + duplicate]), "second");
  const links = [...mixed.markdown.matchAll(/- File: \[.+?\]\((files\/[^)]+)\)/g)];
  assert.deepEqual(links.map(m => decodeURIComponent(m[1])), ["files/" + name, "files/" + duplicate]);
  assert.ok(mixed.markdown.endsWith(copy.replace("Alt text: 図", "Alt text: 図\n  - ![Image 1](images/001.png)")
    .replace("- File: " + name, links[0][0]).replace("- File: " + name, links[1][0])));
  await popup.close();
  assert.deepEqual(requests, []);

  popup = await fixture(dialogue(previewCard("download") + '<a download="local.txt">本文中のファイル</a>'),
    source, () => page.evaluate(() => {
      document.querySelector("a[download]").href = URL.createObjectURL(new Blob(["local"]));
    }));
  await popup.click("save");
  await popup.state("success");
  const preview = await download();
  assert.deepEqual(await page.evaluate(() => [clicks, prevented]), [["download"], [true]]);
  assert.equal(new TextDecoder().decode(preview.zip["files/report.pdf"]), "download");
  assert.equal(new TextDecoder().decode(preview.zip["files/local.txt"]), "local");
  await popup.close();

  popup = await fixture(`<main style="height:200px;overflow:auto" data-octane-hydrate-when="load">
    <ol data-conversation-transcript style="margin:0">
    <li data-message-role="user" id="u" style="height:300px"><div data-user-message-bubble>依頼</div></li>
    <li data-message-role="assistant" id="a" style="height:300px"><div data-assistant-markdown-root>
      <div data-assistant-reasoning-summary>private-marker</div><p>結果</p>
      <p><a hidden></a><button data-generated-file-download="/workspace/private-marker/notes.txt"
        aria-label="Download notes.txt" aria-busy="false" data-file="empty"><strong>notes.txt</strong></button></p>
      <div><span data-message-content-controls><button data-code-copy-state>private-marker</button></span>
      <div>bash</div><pre><code data-code-language="bash">echo ok</code></pre></div></div></li></ol></main>`, shared,
    () => page.evaluate(() => {
      // 公開版はボタンが有効になる前に HTML が表示され、scrollTo だけでは直前の位置に戻る。
      const main = document.querySelector("main");
      let last = main.scrollTop = 400;
      let direction = 0;
      main.onwheel = event => { direction = Math.sign(event.deltaY); };
      main.onscroll = () => {
        if (Math.sign(main.scrollTop - last) === direction) last = main.scrollTop;
        else main.scrollTop = last;
        direction = 0;
      };
      main.onclick = () => {
        if (main.dataset.octaneHydrateWhen) clicks.push("too-early");
      };
    }));
  await popup.click("save");
  await page.evaluate(() => setTimeout(() => {
    delete document.querySelector("main").dataset.octaneHydrateWhen;
  }, 250));
  await popup.state("success");
  const inline = await download();
  assert.equal(inline.zip["files/notes.txt"].length, 0);
  assert.equal(inline.markdown.split("bash").length, 2);
  assert.match(inline.markdown, /### User\n\n依頼\n\n### Assistant\n\n結果\n\n```bash\necho ok\n```/);
  assert.deepEqual(await page.evaluate(() => [clicks, prevented]), [["empty"], [true]]);
  assert.equal(await page.locator("main").evaluate(main => main.scrollTop), 400);
  await popup.close();

  popup = await fixture(dialogue(card("signed", "report.bin")), shared);
  await popup.click("copy");
  await popup.state("success");
  assert.deepEqual(requests, []);
  await popup.click("save");
  await popup.state("success");
  const result = await download();
  const status = await popup.evaluate("document.getElementById('statusDetail').textContent");
  const attachmentSha256 = { "files/report.bin": hash("sha256", remote) };
  const evaluation = evaluateZip(result.bytes, { source: shared, status, attachmentSha256, turns: [
    { role: "User", windows: ["質問"] },
    { role: "Assistant", windows: ["回答"], attachments: ["- File: [report.bin](files/report.bin)"] }
  ] });
  assert.deepEqual(evaluation.failures, []);
  assert.equal(evaluation.attachmentBytes, "matched");
  assert.ok(remote.equals(result.zip["files/report.bin"]));
  assert.deepEqual(requests, [[delivery + "?sig=private-marker", "GET", undefined, undefined, null]]);
  assert.deepEqual(await page.evaluate(() => prevented), [true]);
  await popup.close();
  console.log("OK ChatGPT 生成ファイルの単独・画像同梱 ZIP、同名・空ファイル・公開版・コピー時の取得なし");

  function virtualList(count, attachment, changeBlob = false) {
    const rows = Array.from({ length: count }, (_, i) => `<section data-turn="${i % 2 ? "assistant" : "user"}"
      data-message-id="m${i}" aria-posinset="${i + 1}" aria-setsize="${count}" style="position:absolute;top:${i * 100}px">
      発言 ${i}${attachment(i)}</section>`);
    return fixture(`<main style="height:200px;overflow:auto"><div style="height:${count * 100}px;position:relative"></div></main>`,
      source, () => page.evaluate(({ rows, changeBlob }) => {
        const main = document.querySelector("main");
        let leftLastRow = false;
        main.scrollTop = main.scrollHeight;
        main.onscroll = () => {
          const old = main.querySelector("a[download]");
          if (old) URL.revokeObjectURL(old.href);
          const start = Math.floor(main.scrollTop / 100);
          main.firstElementChild.innerHTML = rows.slice(start, start + 3).join("");
          if (start + 3 < rows.length) leftLastRow = true;
          const a = main.querySelector("a[download]");
          if (a) a.href = URL.createObjectURL(new Blob([leftLastRow && changeBlob ? "changed" : "original"]));
        };
        main.onscroll();
      }, { rows, changeBlob }));
  }
  popup = await virtualList(8, i => i % 2 ? card("item-" + i, "sample.bin") : "");
  await popup.click("save");
  await popup.state("success");
  const history = await download();
  assert.deepEqual(await page.evaluate(() => [clicks.slice().sort(), document.querySelector("main").scrollTop]),
    [["item-1", "item-3", "item-5", "item-7"], 600]);
  const answers = history.markdown.split("### Assistant\n\n").slice(1);
  assert.equal(answers.length, 4);
  answers.forEach((answer, i) => {
    const link = answer.match(/\[sample\.bin\]\((files\/[^)]+)\)/)?.[1];
    assert.equal(new TextDecoder().decode(history.zip[link]), "item-" + (i * 2 + 1));
  });
  await popup.close();
  console.log("OK 仮想リストで同名の生成ファイルを各 1 回だけ取得し、元の発言と対応付けて末尾を復元");

  // 画面に戻るたびに Blob URL は再発行される。同じ中身なら同じ添付として扱う。
  for (const changed of [false, true]) {
    popup = await virtualList(8, i => i === 7 ? '<a download="blob.txt">blob.txt</a>' : "", changed);
    await popup.click("save");
    if (changed) {
      await popup.state("error");
      assert.match(await popup.text(), /発言の内容や順序が一致しません/);
      await noDownload();
    } else {
      await popup.state("success");
      const saved = await download();
      assert.equal(new TextDecoder().decode(saved.zip["files/blob.txt"]), "original");
      assert.equal(saved.markdown.match(/### (User|Assistant)/g).length, 8);
    }
    await popup.close();
  }

  popup = await fixture(dialogue(`<a href="/backend-api/files/private-marker">
    <img alt="図" src="data:image/png;base64,${png.toString("base64")}">chart.png</a>`));
  await popup.click("save");
  await popup.state("success");
  const imageLink = await download();
  assert.ok(imageLink.zip["images/001.png"]?.length);
  assert.match(imageLink.markdown, /- Image: chart.png[\s\S]*images\/001\.png/);
  await popup.close();
  console.log("OK Blob の再発行と内容変更を区別し、ファイルリンク内の画像も保存");

  // ページ側は処理中のままでも、添付 1 件の時間切れだけで本文の走査を止めない。
  popup = await virtualList(12, i => i === 9 ? card("delay", "slow.txt") : "");
  await popup.click("save");
  await popup.state("warning", 22000);
  assert.match(await popup.text(), /一部の添付を保存できません[\s\S]*発言を 12 件取得/);
  await noDownload();
  await popup.click("partial");
  await popup.state("success");
  const allText = await download(".md");
  assert.deepEqual([...allText.markdown.matchAll(/発言 (\d+)/g)].map(m => Number(m[1])), Array.from({ length: 12 }, (_, i) => i));
  assert.match(allText.markdown, /- File: slow.txt/);
  await popup.close();
  await page.evaluate(() => window.send(window.pendingButton));
  assert.deepEqual(await page.evaluate(() => [clicks, prevented, document.querySelector("main").scrollTop]), [["delay"], [true], 1000]);
  await noDownload();
  console.log("OK 生成ファイルの時間切れ後も全 12 発言を取得し、遅延応答の単体保存を抑止");

  for (const unsupported of [
    '<a download="report.pdf" href="/backend-api/estuary/content?id=private-marker">report.pdf</a>',
    '<a download="report.pdf" href="' + delivery + '?sig=private-marker">report.pdf</a>',
    card("unknown", "report.pdf").replace("report.pdf をダウンロード", "Télécharger report.pdf")
      .replace("ファイルをダウンロード", "Télécharger le fichier")
  ]) {
    popup = await fixture(dialogue(unsupported));
    await popup.click("save");
    await popup.state("warning");
    assert.match(await popup.text(), /取得できない生成ファイル/);
    assert.deepEqual(await page.evaluate(() => clicks), []);
    await noDownload();
    await popup.click("partial");
    await popup.state("success");
    assert.match((await download(".md")).markdown, /- File: report.pdf/);
    await popup.close();
  }
  assert.equal(requests.length, 1);

  for (const id of ["renamed", "signed"]) {
    popup = await fixture(dialogue(card(id, "report.pdf")), source, () => page.evaluate(() => {
      document.querySelector("button[data-file]").dataset.name = "report (1).pdf";
    }));
    await popup.click("save");
    await popup.state("warning");
    assert.deepEqual(await page.evaluate(() => prevented), [true]);
    assert.equal(requests.length, 1);
    await noDownload();
    await popup.close();
  }

  popup = await fixture(dialogue(card("normalized", "ガイド.txt").replace(' aria-busy="false"', "")), source,
    () => page.evaluate(() => {
      document.querySelector("[data-file=normalized]").dataset.name = "ガイド.txt".normalize("NFD");
    }));
  await popup.click("save");
  await popup.state("success");
  assert.deepEqual(await page.evaluate(() => prevented), [true]);
  assert.equal(new TextDecoder().decode((await download()).zip["files/ガイド.txt"]), "normalized");
  await popup.close();

  popup = await fixture(dialogue(card("delay", "late.txt")));
  await popup.click("save");
  await page.waitForFunction(() => clicks.length === 1);
  await page.evaluate(() => {
    pendingButton.setAttribute("aria-busy", "false");
    setTimeout(() => window.send(pendingButton), 30);
  });
  await popup.state("success");
  assert.deepEqual(await page.evaluate(() => prevented), [true]);
  assert.equal(new TextDecoder().decode((await download()).zip["files/late.txt"]), "delay");
  await popup.close();
  console.log("OK 取得経路のない添付を単独でも警告し、別名保存を止め、同じ日本語名の正規化差を許容");

  popup = await fixture(dialogue(card("expired", "lost.bin") + card("ok", "kept.txt")));
  await popup.click("save");
  await popup.state("warning");
  assert.match(await popup.text(), /取得できない生成ファイル/);
  await noDownload();
  await popup.click("partial");
  await popup.state("success");
  assert.equal(await popup.evaluate("document.getElementById('statusLabel').innerText"), "ZIP の保存を開始（ファイル 1 件）");
  assert.match(await popup.text(), /一部の添付は名前や説明のみ/);
  const subset = await download();
  assert.deepEqual(Object.keys(subset.zip).sort(), ["conversation.md", "files/kept.txt"]);
  assert.match(subset.markdown, /- File: lost.bin\n- File: \[kept.txt\]\(files\/kept.txt\)/);
  await popup.close();

  popup = await fixture(dialogue(card("expired", "retry.txt")));
  await popup.click("save");
  await popup.state("warning");
  await noDownload();
  await page.locator("[data-file=expired]").evaluate(button => { button.dataset.file = "retried"; });
  await popup.click("retry");
  await popup.state("success");
  assert.equal(new TextDecoder().decode((await download()).zip["files/retry.txt"]), "retried");
  await popup.close();

  popup = await fixture(dialogue(card("invalid", "a.txt") + card("redirect", "b.txt") + card("oversize", "big.bin") +
    '<a href="sandbox:/mnt/data/private-marker">古い添付</a><a download href="https://example.invalid/private-marker">参考</a>'));
  await page.evaluate(delivery => {
    document.querySelector("[data-file=invalid]").dataset.url = delivery.replace(".com", ".com.invalid") + "?sig=fake";
    document.querySelector("[data-file=redirect]").dataset.url = delivery + "?sig=redirect";
  }, delivery);
  await popup.click("save");
  await popup.state("warning");
  await noDownload();
  await popup.click("partial");
  await popup.state("success");
  assert.equal(await popup.evaluate("document.getElementById('statusLabel').innerText"), "Markdown（.md）の保存を開始");
  assert.match(await popup.text(), /発言 2 件。添付は名前や説明のみ/);
  const plain = await download(".md");
  assert.match(plain.markdown, /- File: a.txt\n- File: b.txt\n- File: big.bin\n- File: 古い添付\n- File: 参考/);
  assert.doesNotMatch(plain.markdown, /files\//);
  assert.deepEqual(requests.slice(1), [[delivery + "?sig=redirect", "GET", undefined, undefined, null]]);
  await popup.close();

  for (const control of [card, previewCard]) {
    popup = await fixture(dialogue(control("delay")));
    await popup.click("save");
    await page.waitForFunction(() => clicks.length > 0);
    await popup.close();
    await page.evaluate(() => window.send(document.querySelector("[data-file=delay]")));
    assert.deepEqual(await page.evaluate(() => prevented), [true]);
    await noDownload();
  }

  // 同じ文書で A の取得を中断し、B でも同名のファイルを保存する。遅れて届く A を混ぜない。
  popup = await fixture(dialogue(card("delay", "report.txt")));
  await popup.click("save");
  await page.waitForFunction(() => clicks.length === 1);
  await popup.close();
  await page.evaluate(html => {
    window.previousButton = window.pendingButton;
    const unrelated = previousButton.cloneNode();
    unrelated.dataset.name = "unrelated.txt";
    window.send(unrelated);
    history.pushState({}, "", "/c/synthetic-b");
    document.body.innerHTML = html;
  }, dialogue(card("delay", "report.txt")).replace("回答", "回答 B"));
  popup = await open();
  await popup.click("save");
  await until(() => popup.evaluate("document.getElementById('statusDetail').innerText.includes('発言 2 件')"), "B の取得開始");
  await page.evaluate(() => {
    previousButton.dataset.file = "old";
    window.send(previousButton);
  });
  await page.waitForFunction(() => clicks.length === 2);
  await page.evaluate(() => {
    const current = document.querySelector("[data-file=delay]");
    current.dataset.file = "current";
    window.send(current);
  });
  await popup.state("success");
  const fresh = await download();
  assert.match(fresh.markdown, /synthetic-b[\s\S]*回答 B/);
  assert.equal(new TextDecoder().decode(fresh.zip["files/report.txt"]), "current");
  assert.deepEqual(await page.evaluate(() => prevented), [false, true, true]);
  await popup.close();

  // ボタンの処理中に候補が二つ出た場合は、先着順で選ばない。
  popup = await fixture(dialogue(card("delay")));
  await popup.click("save");
  await page.waitForFunction(() => clicks.length > 0);
  await page.evaluate(() => {
    const button = document.querySelector("[data-file=delay]");
    const other = button.cloneNode();
    other.dataset.file = "unrelated";
    window.send(other);
    window.send(button);
  });
  await popup.state("warning");
  assert.deepEqual(await page.evaluate(() => prevented), [true, true]);
  await noDownload();
  await popup.close();
  console.log("OK 中断直後の別会話に同名ファイルが混入せず、候補が複数なら保存前に警告");

  popup = await fixture(dialogue(card("delay")));
  await popup.click("save");
  await page.waitForFunction(() => clicks.length > 0);
  await page.evaluate(() => {
    document.querySelector("main").dataset.branchId = "other";
    window.send(document.querySelector("[data-file=delay]"));
  });
  await popup.state("error");
  assert.match(await popup.text(), /会話が切り替わりました/);
  await popup.close();
  await noDownload();

  popup = await fixture(dialogue(`<a hidden></a><button data-generated-file-download="/workspace/first/result.txt"
    aria-label="Download result.txt" aria-busy="false" data-file="delay">result.txt</button>`));
  await popup.click("save");
  await page.waitForFunction(() => clicks.length > 0);
  await page.evaluate(() => {
    const button = document.querySelector("[data-file=delay]");
    button.dataset.generatedFileDownload = "/workspace/other/result.txt";
    window.send(button);
  });
  await popup.state("error");
  assert.match(await popup.text(), /発言の内容や順序が一致しません/);
  await popup.close();
  await noDownload();

  popup = await fixture(dialogue(card("unidentified")).replace('data-message-id="a"', ""));
  await popup.click("save");
  await popup.state("warning");
  assert.match(await popup.text(), /取得できない生成ファイル/);
  assert.deepEqual(await page.evaluate(() => clicks), []);
  await popup.close();
  await noDownload();
  console.log("OK 生成ファイルの欠落警告・部分保存・再試行・外部転送拒否・切断・会話変更・識別不能時の操作抑止");
}
