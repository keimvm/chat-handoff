import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    outDir: ".build",
    lib: {
      entry: "src/engine.ts",
      name: "ChatHandoff",
      formats: ["iife"],
      fileName: () => "engine.js"
    }
  },
  test: { include: ["spec/**/*.spec.{ts,mjs}"] }
});
