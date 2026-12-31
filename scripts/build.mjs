import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

async function buildExtension(outDir) {
  const root = resolve("src/extension");

  await build({
    configFile: false,
    root,
    build: {
      outDir,
      emptyOutDir: true,
      modulePreload: false,
      rolldownOptions: {
        input: { popup: resolve(root, "popup.html"), worker: resolve(root, "worker.ts") },
        output: { entryFileNames: "[name].js" }
      }
    }
  });
  await build({
    configFile: false,
    build: {
      outDir,
      emptyOutDir: false,
      lib: { entry: "src/content/connect.ts", formats: ["iife"], name: "HandoffContent", fileName: () => "content.js" }
    }
  });
  await copyFile(resolve(root, "manifest.json"), resolve(outDir, "manifest.json"));
  await copyFile(resolve("node_modules/fflate/LICENSE"), resolve(outDir, "fflate-LICENSE.txt"));
  await mkdir(resolve(outDir, "icons"), { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    const name = `icons/icon-${size}.png`;
    await copyFile(name, resolve(outDir, name));
  }
}

// 普段のブラウザが dist を読み込んでいても、検証時はその内容を変更・再利用しない。
export async function withTestExtension(check) {
  const temp = await mkdtemp(join(tmpdir(), "handoff-build-"));
  const extension = join(temp, "dist");
  try {
    await buildExtension(extension);
    return await check(extension, temp);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildExtension(resolve("dist"));
}
