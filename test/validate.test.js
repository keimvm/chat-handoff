const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  runValidation,
  validateManifestFile,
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
        icons: {
          "16": "icons/icon-16.png",
          "32": "icons/icon-32.png",
          "48": "icons/icon-48.png",
          "128": "icons/icon-128.png"
        },
        action: {
          default_popup: "popup/popup.html",
          default_icon: {
            "16": "icons/icon-16.png",
            "32": "icons/icon-32.png",
            "48": "icons/icon-48.png",
            "128": "icons/icon-128.png"
          }
        },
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

test("validation rejects manifest icon references that are not packaged locally", () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-handoff-icons-"));
  const manifestPath = path.join(fixtureDir, "manifest.json");

  fs.writeFileSync(
    manifestPath,
    JSON.stringify({
      manifest_version: 3,
      name: "ChatGPT Handoff",
      version: "0.1.0",
      icons: {
        "16": "icons/missing-16.png",
        "32": "icons/missing-32.png",
        "48": "icons/missing-48.png",
        "128": "icons/missing-128.png"
      },
      action: {
        default_popup: "popup/popup.html",
        default_icon: {
          "16": "icons/missing-16.png",
          "32": "icons/missing-32.png",
          "48": "icons/missing-48.png",
          "128": "icons/missing-128.png"
        }
      },
      content_scripts: [{ matches: ["https://chatgpt.com/*"], js: ["src/content-script.js"] }]
    })
  );

  assert.throws(() => validateManifestFile(manifestPath), /icon file is missing: icons\/missing-16\.png/);
});

test("validation requires standard extension and action icon sizes", () => {
  const manifest = {
    manifest_version: 3,
    name: "ChatGPT Handoff",
    version: "0.1.0",
    action: { default_popup: "popup/popup.html" },
    content_scripts: [{ matches: ["https://chatgpt.com/*"], js: ["src/content-script.js"] }]
  };

  assert.throws(() => validateManifestObject(manifest), /icons must define 16, 32, 48, and 128 px assets/);

  assert.throws(
    () =>
      validateManifestObject({
        ...manifest,
        icons: {
          "16": "icons/icon-16.png",
          "32": "icons/icon-32.png",
          "48": "icons/icon-48.png",
          "128": "icons/icon-128.png"
        }
      }),
    /action.default_icon must define 16, 32, 48, and 128 px assets/
  );
});

test("validation rejects packaged PNG icons with dimensions that do not match the manifest size", () => {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "chatgpt-handoff-icon-dimensions-"));
  const iconDir = path.join(fixtureDir, "icons");
  const manifestPath = path.join(fixtureDir, "manifest.json");
  const iconPaths = {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png"
  };

  fs.mkdirSync(iconDir);
  for (const iconPath of Object.values(iconPaths)) {
    fs.writeFileSync(path.join(fixtureDir, iconPath), createPngHeader(1, 1));
  }
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({
      manifest_version: 3,
      name: "ChatGPT Handoff",
      version: "0.1.0",
      icons: iconPaths,
      action: {
        default_popup: "popup/popup.html",
        default_icon: iconPaths
      },
      content_scripts: [{ matches: ["https://chatgpt.com/*"], js: ["src/content-script.js"] }]
    })
  );

  assert.throws(
    () => validateManifestFile(manifestPath),
    /icon file has unexpected dimensions: icons\/icon-16\.png must be 16x16 px/
  );
});

function createPngHeader(width, height) {
  const header = Buffer.alloc(24);
  Buffer.from("89504e470d0a1a0a", "hex").copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return header;
}
