const test = require("node:test");
const assert = require("node:assert/strict");

const en = require("../../src/locales/en/translation.json");

test("Clear History says what goes, and mentions no account to someone who has none", () => {
  const { clearAllDescriptionDevice } = en.controlPanel.history;

  assert.match(clearAllDescriptionDevice, /Insights counters/);
  assert.match(clearAllDescriptionDevice, /from this device/);
  assert.doesNotMatch(clearAllDescriptionDevice, /account/);
});
