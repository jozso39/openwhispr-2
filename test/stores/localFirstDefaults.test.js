const test = require("node:test");
const assert = require("node:assert/strict");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// OpenWispr 2: a profile that has never loaded the settings store starts on the
// local engines. The store's load-time migrations derive OpenWhispr Cloud modes
// from an empty profile and persist them, so the defaults have to survive a
// real module evaluation, not just sit in the store's fallbacks.

const TRANSCRIPTION_KEYS = [
  ["transcriptionMode", "useLocalWhisper"],
  ["meetingTranscriptionMode", "meetingUseLocalWhisper"],
  ["uploadTranscriptionMode", "uploadUseLocalWhisper"],
];

const LLM_SCOPE_KEYS = [
  ["cleanupMode", "cleanupProvider", "cleanupModel"],
  ["noteFormattingMode", "noteFormattingProvider", "noteFormattingModel"],
  ["translationMode", "translationProvider", "translationModel"],
  ["chatAgentMode", "chatAgentProvider", "chatAgentModel"],
  ["dictationAgentMode", "dictationAgentProvider", "dictationAgentModel"],
];

async function loadStore(t, initialStorage = {}) {
  const { storage } = installBrowserGlobals(t, { initialStorage });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwispr2-local-first-defaults-test-",
  });
  const mod = await vite.ssrLoadModule("/stores/settingsStore.ts");
  return { storage, mod, state: mod.useSettingsStore.getState() };
}

test("a fresh profile starts every transcription scope on the local engine", async (t) => {
  const { storage, state } = await loadStore(t);

  for (const [mode, useLocal] of TRANSCRIPTION_KEYS) {
    assert.equal(state[mode], "local", mode);
    assert.equal(state[useLocal], true, useLocal);
    assert.equal(storage.getItem(mode), "local", `${mode} is persisted`);
    assert.equal(storage.getItem(useLocal), "true", `${useLocal} is persisted`);
  }
});

test("a fresh profile starts every AI model scope local, with no cloud provider behind it", async (t) => {
  const { storage, mod, state } = await loadStore(t);

  for (const [mode, provider, model] of LLM_SCOPE_KEYS) {
    assert.equal(state[mode], "local", mode);
    assert.equal(state[provider], "", provider);
    assert.equal(state[model], "", model);
    assert.equal(storage.getItem(mode), "local", `${mode} is persisted`);
  }

  // Even a profile that looks signed in routes nothing to OpenWhispr Cloud.
  const signedIn = { ...state, isSignedIn: true };
  assert.equal(mod.selectIsCloudCleanupMode(signedIn), false);
  assert.equal(mod.selectIsCloudNoteFormattingMode(signedIn), false);
  assert.equal(mod.selectIsCloudTranslationMode(signedIn), false);
  assert.equal(mod.selectIsCloudChatAgentMode(signedIn), false);
  assert.equal(mod.selectIsCloudDictationAgentMode(signedIn), false);
  assert.equal(mod.selectResolvedMeetingTranscription(signedIn).transcriptionMode, "local");
  assert.equal(mod.selectResolvedUploadTranscription(signedIn).transcriptionMode, "local");
  assert.equal(mod.selectResolvedUploadTranscription(signedIn).useLocalWhisper, true);
});

test("the local defaults are written once: a later cloud choice survives a reload", async (t) => {
  const { storage } = installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwispr2-local-first-reload-test-",
  });
  const first = await vite.ssrLoadModule("/stores/settingsStore.ts");
  assert.equal(first.useSettingsStore.getState().transcriptionMode, "local");

  // What the Settings mode picker writes when the user deliberately picks Cloud.
  storage.setItem("transcriptionMode", "openwhispr");
  storage.setItem("useLocalWhisper", "false");
  storage.setItem("cleanupMode", "openwhispr");

  vite.moduleGraph.invalidateAll();
  const second = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const state = second.useSettingsStore.getState();
  assert.equal(state.transcriptionMode, "openwhispr");
  assert.equal(state.useLocalWhisper, false);
  assert.equal(state.cleanupMode, "openwhispr");
});

test("a profile that already holds routing settings is left to its own migrations", async (t) => {
  const { state } = await loadStore(t, {
    useLocalWhisper: "false",
    cloudTranscriptionMode: "openwhispr",
    cloudReasoningMode: "openwhispr",
  });

  assert.equal(state.transcriptionMode, "openwhispr");
  assert.equal(state.useLocalWhisper, false);
  assert.equal(state.meetingTranscriptionMode, "openwhispr");
  assert.equal(state.cleanupMode, "openwhispr");
});

// What onboarding's Cloud card writes (OnboardingFlow handleSetupSelection("cloud")):
// the deliberate switch must still reach every scope from the local defaults.
test("choosing OpenWhispr Cloud from a fresh profile moves every scope to Cloud", async (t) => {
  const { mod } = await loadStore(t);
  const s = mod.useSettingsStore.getState();
  s.setIsSignedIn(true);
  s.setCloudTranscriptionForAllScopes({
    useLocalWhisper: false,
    cloudTranscriptionMode: "openwhispr",
    cloudTranscriptionProvider: "openwhispr",
  });
  s.setCloudReasoningForAllScopes({
    cleanupCloudMode: "openwhispr",
    cleanupProvider: "openwhispr",
  });

  const state = mod.useSettingsStore.getState();
  for (const [mode, useLocal] of TRANSCRIPTION_KEYS) {
    assert.equal(state[mode], "openwhispr", mode);
    assert.equal(state[useLocal], false, useLocal);
  }
  assert.equal(mod.selectIsCloudCleanupMode(state), true);
  assert.equal(mod.selectIsCloudNoteFormattingMode(state), true);
  assert.equal(mod.selectIsCloudTranslationMode(state), true);
  assert.equal(mod.selectIsCloudChatAgentMode(state), true);
  assert.equal(mod.selectIsCloudDictationAgentMode(state), true);
});

// What onboarding's BYOK route writes once a provider is picked.
test("choosing a BYOK provider from a fresh profile routes every scope to it", async (t) => {
  const { mod } = await loadStore(t);
  const s = mod.useSettingsStore.getState();
  s.setCloudTranscriptionForAllScopes({
    useLocalWhisper: false,
    cloudTranscriptionMode: "byok",
    cloudTranscriptionProvider: "openai",
    cloudTranscriptionModel: "gpt-4o-mini-transcribe",
  });
  s.setCloudReasoningForAllScopes({
    cleanupCloudMode: "byok",
    cleanupProvider: "openai",
    cleanupModel: "gpt-5-mini",
  });

  const state = mod.useSettingsStore.getState();
  for (const [mode, useLocal] of TRANSCRIPTION_KEYS) {
    assert.equal(state[mode], "providers", mode);
    assert.equal(state[useLocal], false, useLocal);
  }
  for (const scope of [
    "dictationCleanup",
    "noteFormatting",
    "chatIntelligence",
    "dictationAgent",
  ]) {
    const cfg = mod.selectResolvedLLMConfig(state, scope);
    assert.equal(cfg.mode, "providers", `${scope} mode`);
    assert.equal(cfg.provider, "openai", `${scope} provider`);
    assert.equal(cfg.model, "gpt-5-mini", `${scope} model`);
  }
});

// Groq, xAI, Mistral and OpenRouter transcribe recordings but have no live model, so
// note recording cannot use them. On a fresh profile note recording then stays on the
// local engine, never OpenWhispr Cloud; it records once a local model is downloaded.
for (const [provider, model] of [
  ["groq", "whisper-large-v3-turbo"],
  ["xai", "grok-stt"],
  ["mistral", "voxtral-mini-latest"],
  ["openrouter", "mistralai/voxtral-mini-transcribe-3-0"],
]) {
  test(`own-key onboarding with ${provider} keeps note recording local, not on Cloud`, async (t) => {
    const { storage, mod } = await loadStore(t);
    // The call onboarding's provider step makes for an own-key transcription provider.
    mod.useSettingsStore.getState().setCloudTranscriptionForAllScopes({
      useLocalWhisper: false,
      cloudTranscriptionMode: "byok",
      cloudTranscriptionProvider: provider,
      cloudTranscriptionModel: model,
    });

    const state = mod.useSettingsStore.getState();
    assert.equal(state.transcriptionMode, "providers");
    assert.equal(state.cloudTranscriptionProvider, provider);
    assert.equal(state.uploadTranscriptionMode, "providers");
    assert.equal(state.uploadCloudTranscriptionProvider, provider);

    assert.equal(state.meetingTranscriptionMode, "local");
    assert.equal(state.meetingUseLocalWhisper, true);
    assert.equal(storage.getItem("meetingTranscriptionMode"), "local");
  });
}
