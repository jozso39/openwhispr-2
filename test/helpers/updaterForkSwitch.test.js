const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// OpenWispr 2 must never install an upstream OpenWhispr build: unless the fork's
// switch is turned on, the updater sets up no feed and never checks, downloads
// or installs. Runs in its own process, so no other test's switch leaks in.
process.env.NODE_ENV = "production";
delete process.env.OPENWHISPR_PLUS_ENABLE_AUTO_UPDATE;

test("the updater stays off by default and never reaches a feed", async (t) => {
  const calls = { setFeedURL: 0, checkForUpdates: 0, downloadUpdate: 0, quitAndInstall: 0 };
  const autoUpdater = {
    on() {},
    removeListener() {},
    setFeedURL: () => calls.setFeedURL++,
    checkForUpdates: async () => {
      calls.checkForUpdates++;
      return { isUpdateAvailable: false };
    },
    downloadUpdate: async () => calls.downloadUpdate++,
    quitAndInstall: () => calls.quitAndInstall++,
  };
  const originalLoad = Module._load;
  Module._load = function loadWithMocks(request, parent, isMain) {
    if (request === "electron-updater") return { autoUpdater };
    if (request === "electron") {
      const emitter = { on() {}, removeListener() {}, getVersion: () => "0.0.0" };
      return { autoUpdater: emitter, app: emitter };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  t.after(() => {
    Module._load = originalLoad;
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });

  const UpdateManager = require("../../src/updater.js");
  assert.equal(UpdateManager.FORK_AUTO_UPDATE_ENABLED, false);

  const manager = new UpdateManager();
  manager.setAutoUpdatesEnabled(true);
  manager.checkForUpdatesOnStartup();
  t.mock.timers.tick(5 * 60 * 60 * 1000);

  const check = await manager.checkForUpdates();
  assert.equal(check.updateAvailable, false);
  assert.equal((await manager.downloadUpdate()).success, false);
  assert.equal((await manager.installUpdate()).success, false);
  assert.equal((await manager.getUpdateStatus()).isSupported, false);

  assert.deepEqual(calls, {
    setFeedURL: 0,
    checkForUpdates: 0,
    downloadUpdate: 0,
    quitAndInstall: 0,
  });
  manager.cleanup();
});
