const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

const WHISPER = {
  transcriptionMode: "local",
  localTranscriptionProvider: "whisper",
  whisperModel: "small",
};
const CLEANUP = { cleanupMode: "local", cleanupProvider: "qwen", cleanupModel: "gone-model" };

async function loadStore(t, languageProfiles, { electronAPI = {}, storage = {} } = {}) {
  installBrowserGlobals(t, {
    initialStorage: {
      _llmScopeKeysMigrated: "1",
      _dictationAgentSeeded: "1",
      preferredLanguage: "cs",
      transcriptionMode: "local",
      useLocalWhisper: "true",
      whisperModel: "turbo",
      cleanupMode: "local",
      cleanupProvider: "qwen",
      cleanupModel: "qwen3.5-4b-q4_k_m",
      ...(languageProfiles ? { languageProfiles: JSON.stringify(languageProfiles) } : {}),
      ...storage,
    },
    window: { electronAPI },
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-language-profile-store-test-",
    resolveAlias: { "@": path.resolve(__dirname, "../../src") },
  });
  await vite.ssrLoadModule("/models/ModelRegistry.ts");
  return vite.ssrLoadModule("/stores/settingsStore.ts");
}

test("a new install has one mode and dictates on exactly the settings", async (t) => {
  const s = await loadStore(t);
  const { languageProfiles } = s.useSettingsStore.getState();
  assert.equal(languageProfiles.length, 1);
  assert.deepEqual(s.getLanguageProfileSettings(s.getLanguageProfile()), s.getSettings());
});

test("recording in a mode reads its models and leaves the settings alone", async (t) => {
  const s = await loadStore(t, [
    { id: "default" },
    { id: "en", language: "en", transcription: WHISPER },
  ]);
  const inMode = s.getLanguageProfileSettings(s.getLanguageProfile("en"));
  assert.equal(inMode.whisperModel, "small");
  assert.equal(inMode.preferredLanguage, "en");
  assert.equal(s.getSettings().whisperModel, "turbo");
  assert.equal(localStorage.getItem("whisperModel"), "turbo");
  assert.equal(s.getLanguageProfile("deleted").id, "default");
});

test("the switch hotkey changes the active mode, saves it and comes back round", async (t) => {
  const s = await loadStore(t, [{ id: "default" }, { id: "en" }]);
  const store = s.useSettingsStore.getState();
  assert.equal(store.cycleLanguageProfile().id, "en");
  assert.equal(localStorage.getItem("activeLanguageProfileId"), "en");
  assert.equal(s.getLanguageProfile().id, "en");
  assert.equal(store.cycleLanguageProfile().id, "default");
});

test("deleting a mode frees its hotkey first and moves off it when active", async (t) => {
  const calls = [];
  const s = await loadStore(t, [{ id: "default" }, { id: "en", name: "English", hotkey: "F9" }], {
    electronAPI: {
      updateLanguageProfileHotkey: async (profile) => {
        calls.push(profile);
        return { success: true };
      },
    },
    storage: { activeLanguageProfileId: "en" },
  });
  const store = s.useSettingsStore.getState();
  assert.deepEqual(await store.removeLanguageProfile("en"), { success: true });
  assert.deepEqual(calls, [{ id: "en", name: "English", hotkey: "" }]);
  assert.equal(s.useSettingsStore.getState().activeLanguageProfileId, "default");
  assert.equal((await store.removeLanguageProfile("default")).success, false);
  assert.equal(s.useSettingsStore.getState().languageProfiles.length, 1);
});

test("a refused mode hotkey keeps the old one and reports why", async (t) => {
  const s = await loadStore(t, [{ id: "default", hotkey: "F9" }], {
    electronAPI: {
      updateLanguageProfileHotkey: async () => ({ success: false, message: "taken" }),
    },
  });
  const store = s.useSettingsStore.getState();
  assert.deepEqual(await store.setLanguageProfileHotkey("default", "F10"), {
    success: false,
    message: "taken",
  });
  assert.equal(s.useSettingsStore.getState().languageProfiles[0].hotkey, "F9");
});

test("deleting a model only a mode uses moves the mode to Settings and says so", async (t) => {
  const s = await loadStore(t, [
    { id: "default" },
    { id: "en", name: "English", transcription: WHISPER, cleanup: CLEANUP },
  ]);
  s.clearMissingLocalModelSelections((id) => id !== "gone-model");
  s.clearLanguageProfileSpeechModels((id) => id === "small");
  const inMode = s.getLanguageProfileSettings(s.getLanguageProfile("en"));
  assert.equal(inMode.whisperModel, "turbo");
  assert.equal(inMode.cleanupModel, "qwen3.5-4b-q4_k_m");
  assert.equal(localStorage.getItem("cleanupModel"), "qwen3.5-4b-q4_k_m");
  const queued = JSON.parse(localStorage.getItem("retiredModelSwitchesQueue"));
  assert.equal(queued.length, 2);
  assert.ok(
    queued.every(
      (note) => note.to === "English" && note.messageKey === "languageProfiles.modelGone"
    )
  );
});

test("clean-up of retired models spares one only a mode still uses", async (t) => {
  const s = await loadStore(t, [{ id: "default" }, { id: "en", transcription: WHISPER }]);
  assert.ok(s.selectedLocalSpeechModelIds().includes("small"));
});

test("warm-up follows the mode in use for speech and cleanup, not for the other scopes", async (t) => {
  const s = await loadStore(
    t,
    [
      { id: "default" },
      { id: "en", transcription: WHISPER, cleanup: { ...CLEANUP, cleanupModel: "m2" } },
    ],
    { storage: { warmLanguageProfileId: "en" } }
  );
  const warm = s.selectWarmDictationState(s.useSettingsStore.getState());
  assert.equal(warm.whisperModel, "small");
  assert.equal(warm.cleanupModel, "m2");
  s.useSettingsStore.getState().setWarmLanguageProfile("default");
  const state = s.useSettingsStore.getState();
  assert.equal(s.selectWarmDictationState(state), state);
});

test("a retry runs in the mode that made the dictation, or in its language once that is gone", async (t) => {
  const s = await loadStore(t, [
    { id: "default" },
    { id: "en", name: "English", language: "en", transcription: WHISPER },
  ]);
  const inMode = s.getRetrySettings({ language_profile_id: "en", language: "en" });
  assert.equal(inMode.settings.whisperModel, "small");
  assert.equal(inMode.languageProfile.id, "en");
  assert.equal(inMode.deletedMode, undefined);

  const gone = s.getRetrySettings({
    language_profile_id: "old",
    language_profile_name: "Old mode",
    language: "sk",
  });
  assert.equal(gone.settings.whisperModel, "turbo");
  assert.equal(gone.settings.preferredLanguage, "sk");
  assert.equal(gone.deletedMode, "Old mode");

  assert.deepEqual(s.getRetrySettings({}).settings, s.getSettings());
});
