const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

let userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-staged-import-"));
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === "electron") {
    return {
      app: {
        getPath: () => userDataDir,
        getAppPath: () => process.cwd(),
        getVersion: () => "0.0.0",
        getLocale: () => "en",
        isReady: () => false,
      },
      BrowserWindow: { getAllWindows: () => [] },
      safeStorage: { isEncryptionAvailable: () => false },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
process.env.NODE_ENV = "test";
process.resourcesPath ??= userDataDir;

const EnvironmentManager = require("../../src/helpers/environment.js");
const { StagedSettingsImport } = require("../../src/helpers/stagedSettingsImport.js");

const NOTICES = { missingModels: ["Large"], unusableHotkeys: [] };
const plan = (fields = {}) => ({
  storage: { theme: "dark", meetingKey: "F9", translationKey: null, agentName: null },
  modelListUpdates: false,
  dictionary: ["Brno"],
  snippets: [],
  actions: [],
  ...fields,
});

/** One computer: its localStorage, its .env and the lists the database was given. */
function computer(t, { storage = {}, env = {} } = {}) {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-staged-import-"));
  const savedEnv = { ...process.env };
  t.after(() => {
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  });
  for (const key of ["MEETING_KEY", "TRANSLATION_KEY", "OPENWHISPR_MODEL_REGISTRY_MODE"])
    delete process.env[key];
  Object.assign(process.env, env);
  const state = { storage: { ...storage }, added: [], opened: 0, closed: 0, failures: {} };
  const failing = (name) => {
    if (state.failures[name]) throw new Error(`${name} failed`);
  };
  const environmentManager = new EnvironmentManager();
  const staged = new StagedSettingsImport({
    userDataDir,
    environmentManager,
    databaseManager: {
      addImportedLists: (lists) => {
        failing("database");
        state.added.push(lists.dictionary);
      },
    },
    openStorage: async () => {
      failing("open");
      state.opened += 1;
      return {
        read: async (keys) =>
          Object.fromEntries(keys.map((key) => [key, state.storage[key] ?? null])),
        write: async (entries) => {
          for (const [key, value] of Object.entries(entries)) {
            if (value === null) delete state.storage[key];
            else state.storage[key] = value;
            if (state.failures.storage) {
              state.failures.storage = false;
              throw new Error("quota");
            }
          }
        },
        close: () => (state.closed += 1),
      };
    },
  });
  const envFile = () => {
    const file = path.join(userDataDir, ".env");
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  };
  return { state, staged, envFile, environmentManager };
}

const OLD = {
  storage: { theme: "light", translationKey: "F7", agentName: "Ada", untouched: "yes" },
  env: { MEETING_KEY: "F8", TRANSLATION_KEY: "F7", OPENAI_API_KEY: "test-key-of-this-computer" },
};

test("a staged import reaches localStorage, .env and the database, once", async (t) => {
  const { state, staged, envFile } = computer(t, OLD);
  assert.equal(await staged.apply(), false);
  staged.stage(plan(), NOTICES);
  assert.equal(staged.takeResult(), null);
  assert.equal(state.storage.theme, "light");

  assert.equal(await staged.apply(), true);
  assert.deepEqual(state.storage, { theme: "dark", meetingKey: "F9", untouched: "yes" });
  assert.equal(process.env.MEETING_KEY, "F9");
  assert.equal(process.env.TRANSLATION_KEY, undefined);
  assert.match(envFile(), /^MEETING_KEY=F9$/m);
  assert.match(envFile(), /^OPENWHISPR_MODEL_REGISTRY_MODE=off$/m);
  assert.doesNotMatch(envFile(), /TRANSLATION_KEY/);
  assert.deepEqual(state.added, [["Brno"]]);
  assert.equal(state.opened, state.closed);

  assert.equal(await staged.apply(), false);
  assert.deepEqual(staged.takeResult(), { status: "done", notices: NOTICES });
  assert.equal(staged.takeResult(), null);
});

test("the API keys on this computer stay", async (t) => {
  const { staged } = computer(t, OLD);
  staged.stage(plan({ storage: { theme: "dark", OPENAI_API_KEY: "other" } }), NOTICES);
  await staged.apply();
  assert.equal(process.env.OPENAI_API_KEY, "test-key-of-this-computer");
});

for (const step of ["storage", "environment", "database"]) {
  test(`a failure in ${step} puts everything back`, async (t) => {
    const { state, staged, environmentManager } = computer(t, OLD);
    staged.stage(plan(), NOTICES);
    if (step === "environment") {
      const save = environmentManager.saveAllKeysToEnvFile;
      environmentManager.saveAllKeysToEnvFile = async () => {
        environmentManager.saveAllKeysToEnvFile = save;
        throw new Error("disk full");
      };
    } else state.failures[step] = true;

    assert.equal(await staged.apply(), true);
    assert.deepEqual(state.storage, OLD.storage);
    assert.equal(process.env.MEETING_KEY, "F8");
    assert.equal(process.env.TRANSLATION_KEY, "F7");
    assert.equal(process.env.OPENWHISPR_MODEL_REGISTRY_MODE, undefined);
    assert.equal(staged.takeResult().status, "failed");
    assert.equal(await staged.apply(), false);
  });
}

test("a launch that died halfway is finished, or undone to the values from before it", async (t) => {
  const { state, staged } = computer(t, OLD);
  const recordPath = path.join(userDataDir, "settings-import.json");
  staged.stage(plan(), NOTICES);
  const died = JSON.stringify({
    ...JSON.parse(fs.readFileSync(recordPath, "utf8")),
    before: {
      storage: { theme: "light", meetingKey: null, translationKey: "F7", agentName: "Ada" },
      env: { MEETING_KEY: "F8", TRANSLATION_KEY: "F7", OPENWHISPR_MODEL_REGISTRY_MODE: null },
    },
  });
  state.storage.theme = "dark"; // As far as it got.

  // The page not opening leaves nothing to undo with, so the next launch tries again.
  fs.writeFileSync(recordPath, died);
  state.failures.open = true;
  await staged.apply();
  assert.equal(staged.takeResult(), null);

  state.failures = { database: true };
  await staged.apply();
  assert.deepEqual(state.storage, OLD.storage);
  assert.equal(staged.takeResult().status, "failed");

  state.failures = {};
  fs.writeFileSync(recordPath, died);
  await staged.apply();
  assert.equal(state.storage.theme, "dark");
  assert.equal(staged.takeResult().status, "done");
});

test("nothing but a whole plan is staged, and a damaged record is ignored", async (t) => {
  const { staged } = computer(t);
  assert.throws(() => staged.stage({ storage: { theme: 1 } }, NOTICES));
  assert.throws(() => staged.stage(plan({ actions: undefined }), NOTICES));
  fs.writeFileSync(path.join(userDataDir, "settings-import.json"), '{"status":"stag');
  assert.equal(await staged.apply(), false);
  assert.equal(staged.takeResult(), null);
});
