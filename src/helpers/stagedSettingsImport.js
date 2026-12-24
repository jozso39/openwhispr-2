const fs = require("fs");
const path = require("path");
const debugLogger = require("./debugLogger");
const { SETTING_ENV_VARS } = require("../config/settingEnvVars");
const { REGISTRY_UPDATES_OFF } = require("./registryLoader");

const FILE_NAME = "settings-import.json";

/** The variables in .env an import changes, by name (null removes one). */
function envValuesOf({ storage, modelListUpdates }) {
  const values = {};
  for (const [key, variable] of Object.entries(SETTING_ENV_VARS))
    if (Object.hasOwn(storage, key)) values[variable] = storage[key];
  if (typeof modelListUpdates === "boolean")
    values.OPENWHISPR_MODEL_REGISTRY_MODE = modelListUpdates ? null : REGISTRY_UPDATES_OFF;
  return values;
}

function isPlan(plan) {
  return (
    !!plan?.storage &&
    typeof plan.storage === "object" &&
    Object.values(plan.storage).every((value) => value === null || typeof value === "string") &&
    [plan.dictionary, plan.snippets, plan.actions].every(Array.isArray)
  );
}

/**
 * A confirmed settings import, from the confirmation to the next start. Settings live in
 * three places (localStorage, .env and the database), so the import is written down whole
 * first and carried out at launch, before anything has read them. If the app dies on the
 * way, the next launch does it again from the start; if a step fails, what was already
 * written is put back.
 */
class StagedSettingsImport {
  constructor({ userDataDir, environmentManager, databaseManager, openStorage }) {
    this.filePath = path.join(userDataDir, FILE_NAME);
    this.environmentManager = environmentManager;
    this.databaseManager = databaseManager;
    this.openStorage = openStorage;
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    } catch {
      return null;
    }
  }

  _write(record) {
    const temporary = `${this.filePath}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(record), "utf8");
    fs.renameSync(temporary, this.filePath);
  }

  /** `notices` is what the confirmation found missing here, to be repeated afterwards. */
  stage(plan, notices) {
    if (!isPlan(plan)) throw new Error("Not a settings import");
    this._write({ status: "staged", plan, notices });
  }

  /** Carries out a staged import. True when there was one, whichever way it went. */
  async apply() {
    const record = this._read();
    if (record?.status !== "staged") return false;
    const { plan, notices } = record;
    let storage;
    let before = record.before;
    try {
      storage = await this.openStorage();
      // A launch that died halfway has left the old values behind in the record.
      if (!before) {
        const env = envValuesOf(plan);
        before = {
          storage: await storage.read(Object.keys(plan.storage)),
          env: Object.fromEntries(
            Object.keys(env).map((variable) => [variable, process.env[variable] ?? null])
          ),
        };
        this._write({ ...record, before });
      }
      await storage.write(plan.storage);
      await this.environmentManager.saveValues(envValuesOf(plan));
      this.databaseManager.addImportedLists(plan);
      this._finish({ status: "done", notices });
    } catch (error) {
      debugLogger.error("Settings import failed", { error: error.message }, "settings");
      // Old values wait in the record but can't be put back now: the next launch tries again.
      if (before && !storage) return true;
      if (before) await this._putBack(storage, before);
      this._finish({ status: "failed" });
    } finally {
      storage?.close();
    }
    return true;
  }

  async _putBack(storage, before) {
    const steps = [
      () => storage.write(before.storage),
      () => this.environmentManager.saveValues(before.env),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        debugLogger.error("Could not undo settings import", { error: error.message }, "settings");
      }
    }
  }

  // The import is over here, so not being able to say so must not start it again.
  _finish(result) {
    try {
      this._write(result);
    } catch (error) {
      debugLogger.warn("Settings import result not saved", { error: error.message }, "settings");
      fs.rmSync(this.filePath, { force: true });
    }
  }

  /** How the last import went, once. */
  takeResult() {
    const record = this._read();
    if (record?.status !== "done" && record?.status !== "failed") return null;
    fs.rmSync(this.filePath, { force: true });
    return record;
  }
}

module.exports = { StagedSettingsImport };
