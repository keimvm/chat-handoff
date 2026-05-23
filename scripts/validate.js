const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function validateManifestObject(manifest) {
  if (!manifest || manifest.manifest_version !== 3) {
    throw new Error("manifest_version must be 3");
  }

  if (!manifest.name) {
    throw new Error("manifest name is required");
  }

  if (!manifest.version) {
    throw new Error("manifest version is required");
  }

  if (!manifest.action || !manifest.action.default_popup) {
    throw new Error("action.default_popup is required");
  }

  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length === 0) {
    throw new Error("at least one content script is required");
  }

  return true;
}

function validateManifestFile(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  return validateManifestObject(manifest);
}

function listJavaScriptFiles(rootDir) {
  const ignoredDirs = new Set([".git", "node_modules"]);
  const files = [];

  function walk(currentDir) {
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name)) {
          walk(path.join(currentDir, entry.name));
        }
        continue;
      }

      if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push(path.join(currentDir, entry.name));
      }
    }
  }

  walk(rootDir);
  return files;
}

function validateJavaScriptSyntax(files) {
  for (const file of files) {
    childProcess.execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  }
  return true;
}

function runValidation(rootDir) {
  validateManifestFile(path.join(rootDir, "manifest.json"));
  validateJavaScriptSyntax(listJavaScriptFiles(rootDir));
}

if (require.main === module) {
  const rootDir = path.resolve(__dirname, "..");
  runValidation(rootDir);
  console.log("Validation passed.");
}

module.exports = {
  listJavaScriptFiles,
  runValidation,
  validateJavaScriptSyntax,
  validateManifestFile,
  validateManifestObject
};
