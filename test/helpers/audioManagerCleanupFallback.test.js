const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

test("cleanup failure details ride the raw result instead of notifying before paste", async (t) => {
  globalThis.__cleanupFallbackImmediateNotifications = [];
  t.after(() => delete globalThis.__cleanupFallbackImmediateNotifications);

  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-cleanup-fallback-",
    settingsKey: "__audioCleanupFallbackSettings",
    settings: {
      useCleanupModel: true,
      cleanupProvider: "bedrock",
      cleanupMode: "enterprise",
      cleanupDisableThinking: true,
      useDictationAgent: false,
      useDictationTranslation: false,
      preferredLanguage: "en",
      enterpriseSetupMode: "manual",
    },
    mockModules: {
      "/stores/settingsStore": `
        export const getSettings = () => globalThis.__audioCleanupFallbackSettings;
        export const getEffectiveCleanupModel = () => "anthropic.claude-haiku";
        export const selectResolvedLLMConfig = () => ({
          mode: "enterprise",
          provider: "bedrock",
          model: "anthropic.claude-haiku"
        });
        export const isCloudCleanupMode = () => false;
        export const useSettingsStore = { subscribe: () => () => {} };
      `,
      "/dictationAgentInference": `
        export const resolveDictationAgentInference = () => ({
          reachable: false, model: "", displayProvider: "none", config: {}
        });
        export const resolveDictationAgentVisionInference = () => ({
          active: false, model: "", config: {}
        });
      `,
      "/dictationTranslationInference": `
        export const resolveDictationTranslationInference = () => ({
          reachable: false, model: "", displayProvider: "none", config: {}
        });
      `,
      "/stores/cleanupFailureStore": `
        export const recordCleanupFailure = (failure) => {
          globalThis.__cleanupFallbackImmediateNotifications.push(failure);
        };
      `,
    },
  });

  const technicalDetails = {
    status: 503,
    exceptionType: "ServiceUnavailableException",
    requestId: "request-503",
    underlyingError: "AWS overloaded",
  };
  const failure = Object.assign(
    new Error(
      "AWS Bedrock is temporarily unavailable due to high demand. This is an AWS service issue, not an OpenWhispr outage. Please try again in a few minutes."
    ),
    {
      messageKey: "reasoning.enterprise.errors.bedrock.serviceUnavailable",
      action: "Run the command below in your terminal to re-authenticate:",
      actionKey: "reasoning.enterprise.errors.bedrock.actions.reauthenticate",
      copyCommand: "aws sso login --profile company-sso",
      technicalDetails,
    }
  );
  const manager = createManager({
    voiceAgentRequested: false,
    translationRequested: false,
    pendingCleanupFailure: null,
    pendingAssistantConversation: null,
    pendingSelectionEdit: null,
    isReasoningAvailable: async () => true,
    processWithReasoningModel: async () => {
      throw failure;
    },
  });

  const text = await manager.processTranscriptionCore("original dictation", "local");

  assert.equal(text, "original dictation");
  assert.deepEqual(globalThis.__cleanupFallbackImmediateNotifications, []);
  assert.deepEqual(manager._takePendingResultExtras(), {
    cleanupFailure: {
      message: failure.message,
      messageKey: failure.messageKey,
      action: failure.action,
      actionKey: failure.actionKey,
      copyCommand: failure.copyCommand,
      technicalDetails,
    },
  });
  assert.deepEqual(manager._takePendingResultExtras(), {});
});

// The chain translates the raw transcript when cleanup fails, so the dropped cleanup
// has to reach the same toast the plain cleanup route raises (#2091).

test("safePaste reports not pasted when the preload reports that no text was pasted", async (t) => {
  const { createManager, window } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-cleanup-paste-outcome-",
    settingsKey: "__audioCleanupPasteOutcomeSettings",
  });
  const manager = createManager({
    onError: () => assert.fail("a resolved no-op is not a paste error"),
  });
  window.electronAPI.pasteText = async () => ({ success: true, pasted: false });

  assert.deepEqual(await manager.safePaste("onboarding transcript"), {
    pasted: false,
  });
});

test("safePaste reports pasted only when the preload reports a completed paste", async (t) => {
  const { createManager, window } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-cleanup-paste-success-",
    settingsKey: "__audioCleanupPasteSuccessSettings",
  });
  const manager = createManager({
    onError: () => assert.fail("a completed paste must not report an error"),
  });
  window.electronAPI.pasteText = async () => ({ success: true, pasted: true });

  assert.deepEqual(await manager.safePaste("completed transcript"), {
    pasted: true,
  });
});

// The hook tells a paste held back for still-held modifiers apart from an
// ordinary clipboard-only fallback by this reason, so it must survive safePaste.
test("safePaste passes through why a paste was held back", async (t) => {
  const { createManager, window } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-cleanup-paste-held-",
    settingsKey: "__audioCleanupPasteHeldSettings",
  });
  const manager = createManager({
    onError: () => assert.fail("a held-back paste is not a paste error"),
  });
  window.electronAPI.pasteText = async () => ({
    success: true,
    pasted: false,
    reason: "modifiers-held",
  });

  assert.deepEqual(await manager.safePaste("held transcript"), {
    pasted: false,
    reason: "modifiers-held",
  });
});

// A cleanup held up by another model's answer goes in raw on the same path, with
// the wait bounded here, so dictation never sits on a long answer.
test("dictation asks the local model for a bounded wait", async (t) => {
  globalThis.__cleanupFallbackImmediateNotifications = [];
  t.after(() => delete globalThis.__cleanupFallbackImmediateNotifications);
  const received = [];
  globalThis.__cleanupFallbackReceived = received;
  t.after(() => delete globalThis.__cleanupFallbackReceived);

  const { createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-cleanup-busy-wait-",
    settingsKey: "__audioCleanupBusyWaitSettings",
    settings: { useCleanupModel: true, useDictationAgent: false, preferredLanguage: "en" },
    mockModules: {
      "/services/ReasoningService": `
        export default {
          processText: async (_text, _model, _agent, config) => {
            globalThis.__cleanupFallbackReceived.push(config.busyWaitMs);
            return "cleaned";
          },
        };
      `,
    },
  });
  const manager = createManager({});

  assert.equal(await manager.processWithReasoningModel("text", "model", "Agent", {}), "cleaned");
  assert.equal(received.length, 1);
  assert.ok(received[0] > 0 && received[0] <= 3000, `waits ${received[0]} ms`);
});
