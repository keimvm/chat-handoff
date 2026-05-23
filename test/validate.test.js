const assert = require("node:assert/strict");
const test = require("node:test");

const { validateManifestObject } = require("../scripts/validate.js");

test("validation rejects invalid extension metadata", () => {
  assert.throws(
    () => validateManifestObject({ manifest_version: 2 }),
    /manifest_version must be 3/
  );

  assert.throws(
    () => validateManifestObject({ manifest_version: 3, name: "ChatGPT Handoff", version: "0.1.0" }),
    /action.default_popup is required/
  );
});
