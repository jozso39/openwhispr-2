const test = require("node:test");
const assert = require("node:assert/strict");

const config = require("../../electron-builder.json");

// Electron finds its helper apps by CFBundleName, and electron-builder names
// them after the product name with accents decomposed. A bundle name that
// differs from theirs crashes the packaged app at startup.
test("the macOS bundle name matches the helper apps' name", () => {
  const bundleName = config.mac.extendInfo.CFBundleName ?? config.productName;
  assert.equal(bundleName, config.productName.normalize("NFD"));
});
