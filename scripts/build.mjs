import { copyFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";

const outDir = resolve("dist");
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
