const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

const TRANSCRIPTION = [
  ["transcriptionMode", "useLocalWhisper"],
  ["meetingTranscriptionMode", "meetingUseLocalWhisper"],
  ["uploadTranscriptionMode", "uploadUseLocalWhisper"],
];
const LLM = ["cleanup", "noteFormatting", "translation", "chatAgent", "dictationAgent"];

async function load(t, initialStorage) {
  const { storage } = installBrowserGlobals(t, { initialStorage });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhisprplus-cloud-to-local-test-",
  });
  const { moveCloudSelectionsToLocal } = await vite.ssrLoadModule(
    "/stores/cloudToLocalMigration.ts"
  );
  return { storage, move: () => moveCloudSelectionsToLocal(storage, (id) => id === "qwen") };
}

test("every saved OpenWhispr Cloud choice moves to local, with nothing cloud left beside it", async (t) => {
  const saved = {
    cloudTranscriptionProvider: "openwhispr",
    cloudTranscriptionMode: "openwhispr",
    cleanupCloudMode: "openwhispr",
    dictationAgentVisionCloudMode: "openwhispr",
  };
  for (const [mode, useLocal] of TRANSCRIPTION) {
    saved[mode] = "openwhispr";
    saved[useLocal] = "false";
  }
  for (const scope of LLM) {
    saved[`${scope}Mode`] = "openwhispr";
    saved[`${scope}Provider`] = "openwhispr";
    saved[`${scope}Model`] = "gpt-5-mini";
  }
  const { storage, move } = await load(t, saved);

  assert.equal(move().length, TRANSCRIPTION.length + LLM.length);
  for (const [mode, useLocal] of TRANSCRIPTION) {
    assert.equal(storage.getItem(mode), "local", mode);
    assert.equal(storage.getItem(useLocal), "true", useLocal);
  }
  for (const scope of LLM) {
    assert.equal(storage.getItem(`${scope}Mode`), "local", scope);
    assert.equal(storage.getItem(`${scope}Provider`), "", scope);
    assert.equal(storage.getItem(`${scope}Model`), "", scope);
  }
  for (const key of Object.keys(saved)) assert.notEqual(storage.getItem(key), "openwhispr", key);

  assert.deepEqual(move(), [], "a second run has nothing left to move");
});

test("own-key, self-hosted, enterprise and local choices are untouched", async (t) => {
  const saved = {
    transcriptionMode: "providers",
    useLocalWhisper: "false",
    cloudTranscriptionMode: "byok",
    cloudTranscriptionProvider: "groq",
    meetingTranscriptionMode: "self-hosted",
    uploadTranscriptionMode: "local",
    cleanupMode: "providers",
    cleanupProvider: "openai",
    cleanupModel: "gpt-5-mini",
    noteFormattingMode: "enterprise",
    translationMode: "self-hosted",
    chatAgentMode: "local",
    dictationAgentMode: "providers",
  };
  const { storage, move } = await load(t, saved);
  assert.deepEqual(move(), []);
  for (const [key, value] of Object.entries(saved)) assert.equal(storage.getItem(key), value, key);
});

test("a local model picked before the cloud switch is kept", async (t) => {
  const { storage, move } = await load(t, {
    cleanupMode: "openwhispr",
    cleanupProvider: "qwen",
    cleanupModel: "qwen3-4b",
  });
  move();
  assert.equal(storage.getItem("cleanupMode"), "local");
  assert.equal(storage.getItem("cleanupModel"), "qwen3-4b");
});

test("note formatting that was never chosen keeps following dictation cleanup", async (t) => {
  // An earlier app version left the last four behind without ever using them.
  const { storage, move } = await load(t, {
    cleanupMode: "providers",
    cleanupProvider: "openai",
    noteFormattingProvider: "anthropic",
    noteFormattingModel: "claude-sonnet-4-6",
    noteFormattingRemoteUrl: "http://old.lan:8080/v1",
    noteFormattingCloudBaseUrl: "https://old.example.com/v1",
  });
  move();
  assert.equal(
    storage.getItem("noteFormattingMode"),
    null,
    "saving a mode would stop the following"
  );
  for (const key of ["Provider", "Model", "RemoteUrl"]) {
    assert.equal(storage.getItem(`noteFormatting${key}`), null, key);
  }
  assert.equal(
    storage.getItem("noteFormattingCloudBaseUrl"),
    "https://old.example.com/v1",
    "stays with the key saved for it"
  );
});

test("the settings store loads a Cloud profile as local", async (t) => {
  installBrowserGlobals(t, {
    initialStorage: {
      onboardingCompleted: "true",
      _providerSettingsMigrated: "1",
      transcriptionMode: "openwhispr",
      useLocalWhisper: "false",
      cloudTranscriptionMode: "openwhispr",
      cleanupMode: "openwhispr",
      cleanupCloudMode: "openwhispr",
      microphoneSelectionMode: "system",
    },
  });
  const vite = await createRendererServer(t, { cachePrefix: "openwhisprplus-cloud-store-test-" });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const state = useSettingsStore.getState();
  for (const [mode, useLocal] of TRANSCRIPTION) {
    assert.equal(state[mode], "local", mode);
    assert.equal(state[useLocal], true, useLocal);
  }
  for (const scope of LLM) assert.equal(state[`${scope}Mode`], "local", scope);
  assert.equal(state.microphoneSelectionMode, "built-in");
});

// An own-key profile from before note formatting had a mode of its own.
const OWN_KEY_CLEANUP = {
  onboardingCompleted: "true",
  _providerSettingsMigrated: "1",
  _llmScopeKeysMigrated: "1",
  meetingFollowsTranscription: "false",
  meetingFollowsReasoning: "false",
  transcriptionMode: "local",
  cleanupMode: "providers",
  cleanupCloudMode: "byok",
  cleanupProvider: "openai",
  cleanupModel: "gpt-5.2",
};

async function loadStore(t, initialStorage) {
  const { storage } = installBrowserGlobals(t, {
    initialStorage,
    window: { dispatchEvent: () => true },
  });
  const vite = await createRendererServer(t, { cachePrefix: "openwhisprplus-note-follow-test-" });
  const mod = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { buildNoteFormattingOverrides } = await vite.ssrLoadModule(
    "/helpers/noteFormattingOverrides.js"
  );
  const note = () => mod.selectResolvedNoteFormatting(mod.useSettingsStore.getState());
  return { storage, mod, note, overrides: () => buildNoteFormattingOverrides(note(), false) };
}

test("never-chosen note formatting leaves a provider together with dictation cleanup", async (t) => {
  const { storage, mod, note, overrides } = await loadStore(t, OWN_KEY_CLEANUP);
  assert.equal(note().mode, "providers");
  assert.equal(overrides().provider, "openai");

  // What Settings writes on "Self-Hosted": the old provider and model stay behind.
  mod.setResolvedLLMConfig("dictationCleanup", { mode: "self-hosted" });
  mod.setResolvedLLMConfig("dictationCleanup", { remoteUrl: "http://llm.lan:8080/v1" });
  assert.equal(note().mode, "self-hosted");
  assert.equal(overrides().provider, undefined, "no note text to OpenAI any more");
  assert.equal(overrides().lanUrl, "http://llm.lan:8080/v1");

  mod.setResolvedLLMConfig("dictationCleanup", { mode: "local", provider: "", model: "" });
  assert.equal(note().mode, "local");

  // Another window's switch reaches this one as a plain state update.
  mod.useSettingsStore.setState({ cleanupMode: "enterprise" });
  assert.equal(note().mode, "enterprise");
  assert.equal(storage.getItem("noteFormattingMode"), null);
});

test("note formatting stops following cleanup once the user picks something for it", async (t) => {
  for (const patch of [
    { mode: "providers" },
    { provider: "anthropic", model: "claude-sonnet-5-6" },
    { model: "gpt-5-mini" },
    { provider: "custom", model: "my-model" },
  ]) {
    const { storage, mod, note } = await loadStore(t, OWN_KEY_CLEANUP);
    mod.setResolvedLLMConfig("noteFormatting", patch);
    assert.equal(storage.getItem("noteFormattingMode"), "providers", JSON.stringify(patch));
    mod.setResolvedLLMConfig("dictationCleanup", { mode: "self-hosted" });
    assert.equal(note().mode, "providers", JSON.stringify(patch));
  }
});

test("thinking, effort or a half-entered endpoint doesn't stop note formatting following", async (t) => {
  const { storage, mod, note } = await loadStore(t, OWN_KEY_CLEANUP);
  mod.setResolvedLLMConfig("noteFormatting", { reasoningEffort: "low", disableThinking: true });
  mod.setResolvedLLMConfig("noteFormatting", { cloudBaseUrl: "https://llm.example.com/v1" });
  mod.setResolvedLLMConfig("noteFormatting", { customApiKey: "fake" });
  assert.equal(storage.getItem("noteFormattingMode"), null);
  mod.setResolvedLLMConfig("dictationCleanup", { mode: "self-hosted" });
  assert.equal(note().mode, "self-hosted");
});

test("a half-entered endpoint never mixes its URL or key with dictation cleanup's", async (t) => {
  const { mod, note, overrides } = await loadStore(t, {
    ...OWN_KEY_CLEANUP,
    cleanupProvider: "custom",
    cleanupModel: "shared-model",
    cleanupCloudBaseUrl: "https://a.example.com/v1",
  });
  mod.useSettingsStore.setState({ cleanupCustomApiKey: "fake-a" });
  const sent = () => {
    const { baseUrl, customApiKey } = overrides();
    return [baseUrl, customApiKey];
  };
  const cleanups = ["https://a.example.com/v1", "fake-a"];
  assert.deepEqual(sent(), cleanups);

  mod.setResolvedLLMConfig("noteFormatting", { customApiKey: "fake-b" });
  assert.deepEqual(sent(), cleanups, "key typed first");
  mod.setResolvedLLMConfig("noteFormatting", { cloudBaseUrl: "https://b.example.com/v1" });
  assert.deepEqual(sent(), cleanups, "URL typed too, no model yet");

  mod.setResolvedLLMConfig("noteFormatting", { provider: "custom" });
  mod.setResolvedLLMConfig("noteFormatting", { model: "shared-model" });
  assert.deepEqual(sent(), ["https://b.example.com/v1", "fake-b"]);
  assert.equal(note().model, "shared-model");
});
