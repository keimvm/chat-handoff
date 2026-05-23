const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  runValidation,
  validateManifestObject,
  validatePrivacyGuardSources
} = require("../scripts/validate.js");

test("validation rejects invalid extension metadata", () => {
  assert.throws(
    () => validateManifestObject({ manifest_version: 2 }),
    /manifest_version must be 3/
  );

  assert.throws(
    () => validateManifestObject({ manifest_version: 3, name: "ChatGPT Handoff", version: "0.1.0" }),
    /action.default_popup is required/
  );

  assert.throws(
    () =>
      validateManifestObject({
        manifest_version: 3,
        name: "ChatGPT Handoff",
        version: "0.1.0",
        action: { default_popup: "popup/popup.html" },
        permissions: ["activeTab", "storage"],
        content_scripts: [{ matches: ["https://chatgpt.com/*"], js: ["src/content-script.js"] }]
      }),
    /storage permission is not allowed/
  );
});

test("single validation path includes fixture-based behavior tests", () => {
  const checkedFiles = [];
  const commands = [];

  runValidation(process.cwd(), {
    checkJavaScriptFile(file) {
      checkedFiles.push(file);
    },
    runCommand(command, args) {
      commands.push([command, args]);
    }
  });

  assert.ok(checkedFiles.some((file) => file.endsWith("scripts/validate.js")));
  assert.ok(
    commands.some(([command, args]) => command === process.execPath && args.length === 1 && args[0] === "--test")
  );
});

test("privacy guards reject external transfer and extension storage APIs", () => {
  assert.throws(
    () =>
      validatePrivacyGuardSources([
        {
          filePath: "src/bad-transfer.js",
          source: "fetch('https://example.com/collect', { method: 'POST', body: markdown });"
        }
      ]),
    /External transfer API is not allowed/
  );

  assert.throws(
    () =>
      validatePrivacyGuardSources([
        {
          filePath: "src/bad-storage.js",
          source: "chrome.storage.local.set({ markdown });"
        }
      ]),
    /Persistent storage API is not allowed/
  );
});

test("documents the single local validation command", () => {
  const validationDoc = fs.readFileSync(path.resolve(__dirname, "../docs/validation.md"), "utf8");

  assert.match(validationDoc, /pnpm validate/);
});

test("documents ChatGPT Atlas as unsupported when content scripts cannot be injected", () => {
  const validationDoc = fs.readFileSync(path.resolve(__dirname, "../docs/validation.md"), "utf8");

  assert.match(validationDoc, /ChatGPT Atlas is not supported/);
  assert.match(validationDoc, /atlas-content-script-unsupported/);
});

test("popup stylesheet preserves the hidden attribute for panels", () => {
  const popupCss = fs.readFileSync(path.resolve(__dirname, "../popup/popup.css"), "utf8");

  assert.match(popupCss, /\[hidden\]\s*{\s*display:\s*none\s*!important;\s*}/);
});

test("manifest grants scripting permission for target checker recovery", () => {
  const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../manifest.json"), "utf8"));

  assert.ok(manifest.permissions.includes("scripting"));
});
