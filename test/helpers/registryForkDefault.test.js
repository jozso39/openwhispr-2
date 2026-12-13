const test = require("node:test");
const assert = require("node:assert/strict");
const {
  modelRegistryUpdatesEnabled,
  REGISTRY_URL,
  LIVE_REGISTRY_MODE,
  BUNDLED_REGISTRY_MODE,
} = require("../../src/helpers/registryLoader");

// OpenWispr 2 is a hard fork: it never reads upstream OpenWhispr's model catalog.
test("model list updates are off unless the user turned them on", () => {
  assert.equal(modelRegistryUpdatesEnabled({}), false);
  assert.equal(
    modelRegistryUpdatesEnabled({ OPENWHISPR_MODEL_REGISTRY_MODE: BUNDLED_REGISTRY_MODE }),
    false
  );
  assert.equal(modelRegistryUpdatesEnabled({ OPENWHISPR_MODEL_REGISTRY_MODE: "" }), false);
  assert.equal(
    modelRegistryUpdatesEnabled({ OPENWHISPR_MODEL_REGISTRY_MODE: LIVE_REGISTRY_MODE }),
    true
  );
});

test("turned on, the model list comes from this fork, never upstream", () => {
  const url = new URL(REGISTRY_URL);
  assert.equal(url.hostname, "raw.githubusercontent.com");
  assert.match(url.pathname, /^\/jozso39\/openwhispr-2\//);
  assert.doesNotMatch(REGISTRY_URL, /OpenWhispr\/openwhispr|OpenWhispr\/model-registry/);
});
