const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ipcHandlersSource = fs.readFileSync(
  path.join(__dirname, "../../src/helpers/ipcHandlers.js"),
  "utf8"
);

const cleanupHandler = ipcHandlersSource.match(
  /ipcMain\.handle\("cleanup-app", async \(event, expectedGeneration\) => \{([\s\S]*?)ipcMain\.handle\("update-hotkey"/
);

test("explicit device cleanup covers models, credentials, caches, and browser settings", () => {
  assert.ok(cleanupHandler, "cleanup-app handler is present");
  const source = cleanupHandler[1];

  for (const operation of [
    "deleteAllParakeetModels",
    "diarizationManager?.deleteModels",
    "modelManager.deleteAllModels",
    "environmentManager?.clearAllPersistedData",
    "tokenStore.clear",
    "clearStorageData",
    "clearCache",
    "setAutoStartEnabled(false)",
  ]) {
    assert.ok(source.includes(operation), `device cleanup includes ${operation}`);
  }

  for (const cacheName of ["embedding-models", "qdrant-data", "qdrant-data-dev", "yt-dlp"]) {
    assert.ok(source.includes(`"${cacheName}"`), `device cleanup removes ${cacheName}`);
  }

  assert.ok(
    source.includes('"account-scope-binding.json"'),
    "device cleanup removes the account scope binding"
  );

  for (const fileName of [
    "installed-models.json",
    "model-registry.json",
    "model-registry.json.backup",
  ])
    assert.ok(source.includes(`"${fileName}"`), `device cleanup removes ${fileName}`);

  assert.ok(source.includes('"connectors"'), "device cleanup removes encrypted connector logins");
  assert.ok(source.includes("PAID_KEY_CHECKS_FILE"), "device cleanup removes paid key checks");
});

test("Reset app removes the skills folder and its versions folder", () => {
  assert.ok(cleanupHandler, "cleanup-app handler is present");
  const list = cleanupHandler[1].match(/for \(const directoryName of (\[[^\]]*\])\)/);
  assert.ok(list, "device cleanup still removes its userData folders in one list");
  assert.deepEqual(JSON.parse(list[1]), [
    "bin",
    "llama-cpp",
    "connectors",
    "skills",
    "skill-versions",
  ]);
});

// cleanup-app can't run outside Electron (it closes the database, clears
// sessions and relaunches), so this pins the order in its source. Settings
// signs out before calling it, so the revoke must not depend on a signed-in
// account (revokeAllStored reads every account's login from disk). It still
// needs the receipts database, for the cancelled receipts of pending cards,
// and the connector files themselves.
