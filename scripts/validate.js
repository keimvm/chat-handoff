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

  if (
    (Array.isArray(manifest.permissions) && manifest.permissions.includes("storage")) ||
    (Array.isArray(manifest.optional_permissions) && manifest.optional_permissions.includes("storage"))
  ) {
    throw new Error("storage permission is not allowed");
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

function listExtensionRuntimeJavaScriptFiles(rootDir) {
  const runtimeDirs = ["src", "popup", "offscreen"];
  return runtimeDirs.flatMap((dirName) => {
    const dir = path.join(rootDir, dirName);
    if (!fs.existsSync(dir)) {
      return [];
    }
    return listJavaScriptFiles(dir);
  });
}

function validateJavaScriptSyntax(files, options = {}) {
  const checkJavaScriptFile =
    options.checkJavaScriptFile ||
    ((file) => childProcess.execFileSync(process.execPath, ["--check", file], { stdio: "pipe" }));

  for (const file of files) {
    checkJavaScriptFile(file);
  }
  return true;
}

function validatePrivacyGuardSources(sources) {
  const externalTransferPatterns = [
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bnavigator\.sendBeacon\s*\(/
  ];
  const persistentStoragePatterns = [
    /\bchrome\.storage\b/,
    /\blocalStorage\b/,
    /\bsessionStorage\b/,
    /\bindexedDB\b/,
    /\bcaches\b/
  ];

  for (const { filePath, source } of sources) {
    if (externalTransferPatterns.some((pattern) => pattern.test(source))) {
      throw new Error(`External transfer API is not allowed in ${filePath}`);
    }

    if (persistentStoragePatterns.some((pattern) => pattern.test(source))) {
      throw new Error(`Persistent storage API is not allowed in ${filePath}`);
    }
  }

  return true;
}

function validatePrivacyGuards(rootDir) {
  const sources = listExtensionRuntimeJavaScriptFiles(rootDir).map((filePath) => ({
    filePath,
    source: fs.readFileSync(filePath, "utf8")
  }));
  return validatePrivacyGuardSources(sources);
}

function runFixtureTests(rootDir, options = {}) {
  const runCommand =
    options.runCommand ||
    ((command, args) => childProcess.execFileSync(command, args, { cwd: rootDir, stdio: "inherit" }));

  runCommand(process.execPath, ["--test"]);
  return true;
}

function runValidation(rootDir, options = {}) {
  validateManifestFile(path.join(rootDir, "manifest.json"));
  validateJavaScriptSyntax(listJavaScriptFiles(rootDir), options);
  validatePrivacyGuards(rootDir);
  runFixtureTests(rootDir, options);
}

if (require.main === module) {
  const rootDir = path.resolve(__dirname, "..");
  runValidation(rootDir);
  console.log("Validation passed.");
}

module.exports = {
  listJavaScriptFiles,
  listExtensionRuntimeJavaScriptFiles,
  runFixtureTests,
  runValidation,
  validateJavaScriptSyntax,
  validateManifestFile,
  validateManifestObject,
  validatePrivacyGuards,
  validatePrivacyGuardSources
};
