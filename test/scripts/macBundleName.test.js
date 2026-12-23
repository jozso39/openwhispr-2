const test = require("node:test");
const assert = require("node:assert/strict");

const config = require("../../electron-builder.json");

// Electron finds its helper apps by CFBundleName. electron-builder writes the
// helpers' names decomposed (z + U+030C), so a composed ž here crashes the app
// at startup.
test("the macOS bundle name is the decomposed product name, like the helper apps", () => {
  const bundleName = config.mac.extendInfo.CFBundleName;
  assert.equal(bundleName, config.productName.normalize("NFD"));
  assert.notEqual(bundleName, config.productName.normalize("NFC"));
});
