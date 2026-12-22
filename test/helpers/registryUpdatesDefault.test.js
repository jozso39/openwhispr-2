const test = require("node:test");
const assert = require("node:assert/strict");
const {
  modelRegistryUpdatesEnabled,
  REGISTRY_URL,
  REGISTRY_UPDATES_OFF,
} = require("../../src/helpers/registryLoader");

test("model list updates are on unless the user turned them off", () => {
  const enabled = (mode) => modelRegistryUpdatesEnabled({ OPENWHISPR_MODEL_REGISTRY_MODE: mode });
  assert.equal(modelRegistryUpdatesEnabled({}), true);
  assert.equal(enabled("live"), true);
  assert.equal(enabled(REGISTRY_UPDATES_OFF), false);
});

// Builds where updates were off by default wrote "bundled" into every profile's .env.
test("the old off default saved in a profile doesn't keep updates off", () => {
  assert.equal(modelRegistryUpdatesEnabled({ OPENWHISPR_MODEL_REGISTRY_MODE: "bundled" }), true);
});

test("the model list comes from OpenWhispr's published branch", () => {
  assert.equal(
    REGISTRY_URL,
    "https://raw.githubusercontent.com/OpenWhispr/openwhispr/model-registry-published/v2/manifest.json"
  );
});
