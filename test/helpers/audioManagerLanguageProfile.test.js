const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

const SLOVAK =
  "Ahoj Peter, posielam ti tie podklady, ktoré sme včera preberali. Môžeš sa na ne pozrieť ešte dnes? Potrebujeme to mať hotové do piatku.";

const ENGLISH_MODE = {
  id: "en",
  name: "English mail",
  language: "en",
  cleanupPrompt: "Write it as a polite e-mail.",
  transcription: {
    transcriptionMode: "local",
    localTranscriptionProvider: "whisper",
    whisperModel: "small",
  },
  cleanup: { cleanupMode: "local", cleanupProvider: "qwen", cleanupModel: "mode-model" },
};

async function setup(t) {
  installBrowserGlobals(t, {
    initialStorage: {
      _llmScopeKeysMigrated: "1",
      _dictationAgentSeeded: "1",
      agentName: "Jarvis",
    },
    window: { dispatchEvent() {} },
  });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-audio-language-profile-",
    mockModules: {
      "/utils/logger":
        "export default { debug() {}, info() {}, warn() {}, error() {}, logReasoning() {} };",
    },
  });
  const AudioManager = (await vite.ssrLoadModule("/helpers/audioManager.js")).default;
  const service = (await vite.ssrLoadModule("/services/ReasoningService.ts")).default;
  t.after(() => service.destroy());
  const store = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { usePolicyStore } = await vite.ssrLoadModule("/stores/policyStore.ts");
  const { createLanguageProfile } = await vite.ssrLoadModule("/utils/languageProfiles.ts");
  usePolicyStore.setState({ status: "unmanaged", policy: null });
  const modes = [createLanguageProfile("default"), createLanguageProfile("en", ENGLISH_MODE)];
  store.useSettingsStore.setState({
    languageProfiles: modes,
    preferredLanguage: "auto",
    useLocalWhisper: true,
    whisperModel: "turbo",
    useCleanupModel: true,
    cleanupMode: "local",
    cleanupProvider: "qwen",
    cleanupModel: "settings-model",
    useDictationAgent: false,
    toneStyleEnabled: false,
    customPrompts: { cleanup: "" },
    customDictionary: [],
    uiLanguage: "en",
  });
  const requests = [];
  service.processText = async (text, model, _agent, config) => {
    requests.push({ model, config });
    return text;
  };
  service.isAvailable = async () => true;
  const cancelled = [];
  const manager = Object.assign(Object.create(AudioManager.prototype), {
    languageProfile: null,
    voiceAgentRequested: false,
    translationRequested: false,
    preparedMicCapture: { active: false },
    cancelPreparedMicCapture: () => cancelled.push(true),
    reasoningAvailabilityCache: { value: false, expiresAt: 0 },
    cachedReasoningPreference: null,
    consumeToneStyle: async () => null,
  });
  return { manager, modes, requests, cancelled, store };
}

test("a dictation in a mode is cleaned with its language, prompt and model", async (t) => {
  const { manager, modes, requests } = await setup(t);
  manager.captureLanguageProfile(modes[1]);
  // What the speech model or the text says loses to the language the mode names.
  await manager.processTranscription(SLOVAK, "test", () => false, { transcriptLanguage: "sk" });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "mode-model");
  assert.equal(requests[0].config.language, "en");
  assert.equal(requests[0].config.cleanupPrompt, "Write it as a polite e-mail.");
  assert.equal(requests[0].config.provider, "qwen");
  assert.equal(manager.dictationSettings().whisperModel, "small");
});

test("the built-in mode still detects the language and uses the settings", async (t) => {
  const { manager, modes, requests } = await setup(t);
  manager.captureLanguageProfile(modes[0]);
  await manager.processTranscription(SLOVAK, "test", () => false);
  assert.equal(requests[0].model, "settings-model");
  assert.equal(requests[0].config.language, "sk");
  assert.equal(requests[0].config.cleanupPrompt, undefined);
  assert.equal(requests[0].config.provider, undefined);
});

test("editing a mode does not reach the dictation already recording in it", async (t) => {
  const { manager, modes, store } = await setup(t);
  manager.captureLanguageProfile(modes[1]);
  store.useSettingsStore.getState().updateLanguageProfile("en", { language: "cs" });
  assert.equal(manager.fixedLanguage(), "en");
  assert.equal(manager.dictationSettings().preferredLanguage, "en");
});

test("history keeps the mode and language, the mode's before the detected one", async (t) => {
  const { manager, modes } = await setup(t);
  assert.deepEqual(manager.historyFields(SLOVAK, modes[1]), {
    languageProfileId: "en",
    languageProfileName: "English mail",
    language: "en",
  });
  assert.equal(manager.historyFields(SLOVAK, modes[0]).language, "sk");
  assert.equal(manager.historyFields("Ok.", modes[0]).language, null);
  assert.equal(manager.historyFields(SLOVAK, null).languageProfileId, null);
});

test("a microphone opened for another speech engine is let go", async (t) => {
  const { manager, modes, cancelled } = await setup(t);
  manager.preparedMicCapture = { active: true };
  manager.captureLanguageProfile(modes[0]);
  assert.equal(cancelled.length, 0, "same speech model as the settings");
  manager.captureLanguageProfile(modes[1]);
  assert.equal(cancelled.length, 0, "another Whisper size records the same way");
  manager.captureLanguageProfile({
    ...modes[1],
    transcription: {
      transcriptionMode: "local",
      localTranscriptionProvider: "nvidia",
      parakeetModel: "parakeet-tdt-0.6b-v3",
    },
  });
  assert.equal(cancelled.length, 1);
});
