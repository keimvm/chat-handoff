const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const REQUIRED_ICON_SIZES = ["16", "32", "48", "128"];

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

  validateIconDefinition(manifest.icons, "icons");
  validateIconDefinition(manifest.action.default_icon, "action.default_icon");

  return true;
}

function validateIconDefinition(iconDefinition, fieldName) {
  if (!iconDefinition || typeof iconDefinition !== "object" || Array.isArray(iconDefinition)) {
    throw new Error(`${fieldName} must define 16, 32, 48, and 128 px assets`);
  }

  for (const size of REQUIRED_ICON_SIZES) {
    if (typeof iconDefinition[size] !== "string" || iconDefinition[size].length === 0) {
      throw new Error(`${fieldName} must define 16, 32, 48, and 128 px assets`);
    }
  }
}

function validateManifestFile(manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  validateManifestObject(manifest);
  validateManifestIconFiles(manifest, path.dirname(manifestPath));
  return true;
}

function validateManifestIconFiles(manifest, rootDir) {
  const iconReferences = [];

  if (manifest.icons && typeof manifest.icons === "object") {
    iconReferences.push(...Object.entries(manifest.icons));
  }

  if (manifest.action && manifest.action.default_icon && typeof manifest.action.default_icon === "object") {
    iconReferences.push(...Object.entries(manifest.action.default_icon));
  }

  const checkedPaths = new Set();
  for (const [size, iconPath] of iconReferences) {
    const absoluteIconPath = path.resolve(rootDir, iconPath);
    if (!fs.existsSync(absoluteIconPath)) {
      throw new Error(`icon file is missing: ${iconPath}`);
    }

    const checkKey = `${size}:${iconPath}`;
    if (!checkedPaths.has(checkKey)) {
      validatePngDimensions(absoluteIconPath, Number(size), Number(size), iconPath);
      checkedPaths.add(checkKey);
    }
  }
}

function validatePngDimensions(iconPath, expectedWidth, expectedHeight, displayPath) {
  const header = fs.readFileSync(iconPath, { encoding: null, flag: "r" }).subarray(0, 24);
  const pngSignature = "89504e470d0a1a0a";

  if (header.length < 24 || header.subarray(0, 8).toString("hex") !== pngSignature) {
    throw new Error(`icon file is not a PNG: ${displayPath}`);
  }

  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new Error(
      `icon file has unexpected dimensions: ${displayPath} must be ${expectedWidth}x${expectedHeight} px`
    );
  }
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
  validateIconDefinition,
  validateManifestFile,
  validateManifestIconFiles,
  validateManifestObject,
  validatePngDimensions,
  validatePrivacyGuards,
  validatePrivacyGuardSources
};
