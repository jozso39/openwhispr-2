const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

async function load(t, initialStorage) {
  const { storage } = installBrowserGlobals(t, { initialStorage });
  const vite = await createRendererServer(t, { cachePrefix: "openwhisprplus-mic-default-test-" });
  const { migrateMicrophoneSelection } = await vite.ssrLoadModule("/stores/microphoneDefault.ts");
  const migrate = () => {
    migrateMicrophoneSelection(storage);
    return storage.getItem("microphoneSelectionMode");
  };
  return { storage, migrate };
}

test("a new profile prefers the built-in microphone", async (t) => {
  const { storage, migrate } = await load(t, {});
  assert.equal(migrate(), "built-in");
  assert.equal(storage.getItem("preferBuiltInMic"), "true");
});

test("a saved System default moves to built-in once, and a later choice of it sticks", async (t) => {
  const { storage, migrate } = await load(t, {
    microphoneSelectionMode: "system",
    preferBuiltInMic: "false",
  });
  assert.equal(migrate(), "built-in");
  assert.equal(storage.getItem("preferBuiltInMic"), "true");

  storage.setItem("microphoneSelectionMode", "system");
  assert.equal(migrate(), "system");
  assert.equal(migrate(), "system");
  assert.equal(storage.getItem("preferBuiltInMic"), "false");
});

test("System default chosen on a new profile sticks", async (t) => {
  const { storage, migrate } = await load(t, {});
  migrate();
  storage.setItem("microphoneSelectionMode", "system");
  assert.equal(migrate(), "system");
});

test("a chosen microphone is kept", async (t) => {
  const { migrate } = await load(t, {
    microphoneSelectionMode: "specific",
    selectedMicDeviceId: "usb",
  });
  assert.equal(migrate(), "specific");
});

for (const [name, saved, expected] of [
  ["a device", { selectedMicDeviceId: "usb" }, "specific"],
  ["the default device", { selectedMicDeviceId: "default" }, "built-in"],
  ["the built-in switch", { preferBuiltInMic: "true", selectedMicDeviceId: "usb" }, "built-in"],
]) {
  test(`a profile from before the modes that saved ${name} becomes ${expected}`, async (t) => {
    const { migrate } = await load(t, saved);
    assert.equal(migrate(), expected);
  });
}
