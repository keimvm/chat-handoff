import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import { evaluateZip } from "./eval-export.mjs";
import { until } from "./popup-test.mjs";

// 読み込み済みの画像だけを使う。別オリジンの画像も模擬し、実サイトには接続しない。
export async function verifyImages({ page, open, downloads }) {
  const source = "https://chatgpt.com/c/images";
  await page.goto(source);
  const [red, blue] = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    return ["red", "blue"].map(color => {
      context.fillStyle = color;
      context.fillRect(0, 0, 128, 128);
      // 分割転送になるように不透明な模様を加える。
      for (let x = 0; x < 128; x++) {
        for (let y = 0; y < 128; y++) {
          if ((x + y) % 2) continue;
          context.fillStyle = `rgb(${x * 2} ${y * 2} ${x ^ y})`;
          context.fillRect(x, y, 1, 1);
        }
      }
      return canvas.toDataURL();
    });
  });
  const png = url => Buffer.from(url.split(",")[1], "base64");
  const external = "https://example.invalid/private-marker.png";
  let requests = 0;
  await page.route(external, route => {
    requests++;
    return route.fulfill({ contentType: "image/png", body: png(red) });
  });
  const files = () => readdir(downloads);
  const original = new Set(await files());
  async function download(extension) {
    const name = await until(async () => (await files()).find(file => !original.has(file) && file.endsWith(extension)),
      "保存結果がない " + extension);
    original.add(name);
    assert.ok(name.startsWith(`画像 ${number}_`));
    return readFile(join(downloads, name));
  }

  // 試験用の保存先では同名のファイルが上書きされるため、画面ごとに会話名を変える。
  let number = 0;
  const fixture = (question, answer) => page.setContent(`<title>画像 ${++number}</title>
    <main><section data-turn="user" data-message-id="u"><div class="whitespace-pre-wrap">質問</div>${question}</section>
      <section data-turn="assistant" data-message-id="a"><div class="markdown"><p>回答</p>${answer}
        <img alt="" width="16" height="16" src="${red}"><img hidden alt="private-marker" src="${red}">
        <a data-testid="chatgpt-citation" href="https://example.invalid/source"><img alt="private-marker" src="${blue}">出典</a>
      </div></section></main>`);
  const card = `<button data-testid="file-attachment" aria-label="../写真.png"><img alt="赤" src="${red}"></button>`;
  const generated = `<div data-testid="generated-image"><button><img title="../写真.png" alt="青" src="${blue}"></button></div>`;
  const denied = `<img alt="読めない画像" src="${external}">`;
  await fixture(card, generated);
  const popup = await open();
  await popup.click("copy");
  await popup.state("success");
  const [copy] = await popup.evaluate("copies");
  assert.match(copy, /Alt text: 赤[\s\S]*### Assistant[\s\S]*Alt text: 青/);
  assert.doesNotMatch(copy, /data:image|images\/|private-marker/);
  await popup.click("save");
  await popup.state("success");
  assert.equal(await popup.evaluate("document.getElementById('statusLabel').innerText"), "ZIP の保存を開始（画像 2 枚）");
  const archive = await download(".zip");
  const status = await popup.evaluate("document.getElementById('statusDetail').textContent");
  const attachmentSha256 = {
    "images/001.png": hash("sha256", png(red)), "images/002.png": hash("sha256", png(blue))
  };
  const result = evaluateZip(archive, { source, status, attachmentSha256, turns: [
    { role: "User", windows: ["質問"], attachments: [
      "- Image: ../写真.png", "  - Alt text: 赤", "  - ![Image 1](images/001.png)"
    ] },
    { role: "Assistant", windows: ["回答 出典"], links: ["https://example.invalid/source"], attachments: [
      "- Image: ../写真.png", "  - Alt text: 青", "  - ![Image 2](images/002.png)"
    ] }
  ] });
  assert.deepEqual(result.failures, []);
  assert.equal(result.attachmentBytes, "matched");
  const zip = unzipSync(archive);
  assert.deepEqual(Object.keys(zip).sort(), ["conversation.md", "images/001.png", "images/002.png"]);
  assert.ok(png(red).equals(zip["images/001.png"]));
  assert.ok(png(blue).equals(zip["images/002.png"]));
  const md = new TextDecoder().decode(zip["conversation.md"]);
  assert.ok(md.includes("- Source: " + source + "\n"));
  assert.ok(md.endsWith(copy.replace("Alt text: 赤", "Alt text: 赤\n  - ![Image 1](images/001.png)")
    .replace("Alt text: 青", "Alt text: 青\n  - ![Image 2](images/002.png)")));
  await popup.close();

  await fixture(card, denied);
  const loaded = requests;
  assert.equal(loaded, 1);
  const partial = await open();
  await partial.click("save");
  await partial.state("warning");
  assert.match(await partial.text(), /読み取れない画像/);
  assert.deepEqual(new Set(await files()), original);
  await partial.click("partial");
  await partial.state("success");
  const subset = unzipSync(await download(".zip"));
  assert.deepEqual(Object.keys(subset).sort(), ["conversation.md", "images/001.png"]);
  assert.ok(png(red).equals(subset["images/001.png"]));
  const partialText = new TextDecoder().decode(subset["conversation.md"]);
  assert.match(partialText, /Alt text: 読めない画像/);
  assert.doesNotMatch(partialText, /002.png|private-marker/);
  assert.equal(requests, loaded);
  await partial.close();

  await fixture("", denied);
  const none = await open();
  await none.click("save");
  await none.state("warning");
  assert.deepEqual(new Set(await files()), original);
  await none.click("partial");
  await none.state("success");
  const plain = (await download(".md")).toString();
  assert.match(plain, /Alt text: 読めない画像/);
  assert.doesNotMatch(plain, /images\/|private-marker/);
  await none.close();
  await fixture("", denied);
  const retry = await open();
  await retry.click("save");
  await retry.state("warning");
  await page.locator("img[alt='読めない画像']").evaluate(async (image, src) => {
    image.src = src;
    await image.decode();
  }, blue);
  await retry.click("retry");
  await retry.state("success");
  const retried = unzipSync(await download(".zip"));
  assert.ok(png(blue).equals(retried["images/001.png"]));
  await retry.close();

  // 寸法指定のない SVG も画面上の大きさで描画し、透過した部分には表示時の背景を残す。
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 25"><rect width="50" height="25" fill="red"/></svg>';
  await fixture("", `<div style="background:rgb(12,34,56)">
    <img style="width:640px" src="data:image/svg+xml,${encodeURIComponent(svg)}"></div>`);
  const vector = await open();
  await vector.click("save");
  await vector.state("success");
  const high = unzipSync(await download(".zip"));
  const diagram = await page.evaluate(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixel = x => [...ctx.getImageData(x, 5, 1, 1).data];
    return { width: canvas.width / devicePixelRatio, left: pixel(5), right: pixel(canvas.width - 5) };
  }, "data:image/png;base64," + Buffer.from(high["images/001.png"]).toString("base64"));
  assert.deepEqual(diagram, { width: 640, left: [255, 0, 0, 255], right: [12, 34, 56, 255] });
  await vector.close();

  await fixture(`<button data-testid="file-attachment" aria-label="資料.pdf">
    <img alt="PDF" width="16" height="16" src="${red}"></button>`,
    `<button aria-label="拡大"><img alt="" src="${blue}"></button>`);
  const controls = await open();
  await controls.click("save");
  await controls.state("success");
  const previews = unzipSync(await download(".zip"));
  assert.deepEqual(Object.keys(previews).sort(), ["conversation.md", "images/001.png"]);
  assert.match(new TextDecoder().decode(previews["conversation.md"]), /- File: 資料\.pdf/);
  assert.ok(png(blue).equals(previews["images/001.png"]));
  await controls.close();
  assert.deepEqual(new Set(await files()), original);
  console.log("OK 添付・生成画像の ZIP、画像の内容・発言との対応、追加通信なし、保存前の警告と部分保存");
}
