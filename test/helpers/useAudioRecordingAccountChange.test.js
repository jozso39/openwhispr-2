const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const en = require("../../src/locales/en/translation.json");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

const FAKE_AUDIO_MANAGER_SOURCE = `
export const managers = [];
export default class FakeAudioManager {
  constructor() {
    managers.push(this);
  }
  getState() {
    return {};
  }
  setCallbacks(callbacks) {
    this.callbacks = callbacks;
  }
  recoverInterruptedRecordings() {}
  shouldUseStreaming() {
    return false;
  }
  cancelPreparedMicCapture() {}
  cleanup() {}
  async saveTranscription(...args) {
    (this.saved ||= []).push(args);
    return true;
  }
}
`;

// A command goes to the agent window through main, or during onboarding to
// the headless responder; both sit behind the account check.
async function renderHook(
  t,
  accountChanged,
  { onboarded = true, keepHistory = true, snippets = null, delivered = true } = {}
) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  const noopDispose = () => () => {};
  const checkedTimes = [];
  const commands = [];
  const toasts = [];
  const demoEvents = [];
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        onToggleDictation: noopDispose,
        onToggleVoiceAgent: noopDispose,
        onToggleTranslation: noopDispose,
        onStartDictation: noopDispose,
        onPrepareDictation: noopDispose,
        onCancelDictationPreparation: noopDispose,
        onStopDictation: noopDispose,
        dictationLifecycleStateChanged: () => {},
        accountChangedSince: async (occurredAt) => {
          checkedTimes.push(occurredAt);
          return typeof accountChanged === "function" ? accountChanged() : accountChanged;
        },
        submitAgentCommand: async (command) => {
          commands.push(command);
          return delivered;
        },
      },
    },
  });
  if (onboarded) localStorage.setItem("onboardingCompleted", "true");
  if (!keepHistory) localStorage.setItem("dataRetentionEnabled", "false");
  if (snippets) localStorage.setItem("snippets", JSON.stringify(snippets));
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-audio-recording-account-change-",
    mockModules: { "/helpers/audioManager": FAKE_AUDIO_MANAGER_SOURCE },
  });
  const { useAudioRecording } = await vite.ssrLoadModule("/hooks/useAudioRecording.js");
  const { managers } = await vite.ssrLoadModule("/helpers/audioManager");

  function Harness() {
    useAudioRecording((toast) => toasts.push(toast), {
      onDemoEvent: (event) => demoEvents.push(event),
      onOnboardingAssistantCommand: (command) => commands.push(command),
    });
    return null;
  }
  root = createRoot(container);
  await React.act(async () => {
    root.render(React.createElement(Harness));
  });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { useEnterpriseIdentityStore, captureInferenceOwner } = await vite.ssrLoadModule(
    "/stores/enterpriseIdentityStore.ts"
  );
  return {
    manager: managers.at(-1),
    commands,
    checkedTimes,
    toasts,
    demoEvents,
    useSettingsStore,
    useEnterpriseIdentityStore,
    captureInferenceOwner,
  };
}

const voiceCommandResult = {
  success: true,
  text: "what's on my calendar",
  rawText: "what's on my calendar",
  source: "local",
  analyticsOccurredAt: "2026-11-03T10:00:00.000Z",
  assistantConversation: { transcript: "what's on my calendar" },
};

const managedIdentity = {
  accountId: "member",
  workspaceId: "workspace-a",
  authGeneration: 1,
  managedScopes: ["dictationAgent"],
};

for (const [label, accountChanged, expected] of [
  ["the next account's snippets never expand into", true, "send my addr"],
  ["the account's own snippets still expand in", false, "send my 1 Main St"],
]) {
  test(`${label} a dictation spoken before an account switch`, async (t) => {
    const { manager, useSettingsStore } = await renderHook(t, accountChanged, {
      snippets: [{ trigger: "addr", replacement: "1 Main St" }],
    });
    assert.equal(useSettingsStore.getState().snippets.length, 1, "the fixture loaded");
    const saved = [];
    manager.saveTranscription = async (text) => {
      saved.push(text);
      return true;
    };
    manager.safePaste = async () => ({ success: true });

    await React.act(async () => {
      await manager.callbacks.onTranscriptionComplete({
        success: true,
        text: "send my addr",
        rawText: "send my addr",
        source: "local",
        analyticsOccurredAt: voiceCommandResult.analyticsOccurredAt,
      });
    });

    assert.equal(saved[0] ?? null, expected);
  });
}

for (const keepHistory of [true, false]) {
  test(`a dictation whose managed route was left is ${keepHistory ? "kept in history" : "not saved"}, never pasted`, async (t) => {
    const { manager, commands, toasts, useEnterpriseIdentityStore, captureInferenceOwner } =
      await renderHook(t, false, { keepHistory });
    useEnterpriseIdentityStore.setState({
      ...managedIdentity,
      managedScopes: ["dictationCleanup"],
    });
    const sameOwner = captureInferenceOwner(["dictationCleanup"]);
    useEnterpriseIdentityStore.setState({ workspaceId: "workspace-b", managedScopes: [] });
    await React.act(async () => {
      await manager.callbacks.onTranscriptionComplete(
        {
          success: true,
          text: "Cleaned under the workspace",
          rawText: "cleaned under the workspace",
          clientTranscriptionId: "dictation-1",
          analyticsOccurredAt: "2026-12-01T10:00:00.000Z",
        },
        sameOwner
      );
    });
    assert.deepEqual(manager.saved, [
      [
        "Cleaned under the workspace",
        "cleaned under the workspace",
        { clientTranscriptionId: "dictation-1", analyticsOccurredAt: "2026-12-01T10:00:00.000Z" },
      ],
    ]);
    assert.equal(commands.length, 0);
    assert.deepEqual(
      toasts.map((toast) => toast.description),
      [
        keepHistory
          ? en.hooks.audioRecording.workspaceChanged.descriptionSaved
          : en.hooks.audioRecording.workspaceChanged.description,
      ]
    );
  });
}

test("route-fenced dictation toast distinguishes transcript, audio-only, and failed recovery", async (t) => {
  const { manager, toasts } = await renderHook(t, false, { keepHistory: true });
  await React.act(async () => {
    manager.callbacks.onRouteFenced({ saved: true, kind: "transcript" });
    manager.callbacks.onRouteFenced({ saved: true, kind: "audio" });
    manager.callbacks.onRouteFenced({ saved: false, kind: "none" });
  });
  assert.deepEqual(
    toasts.map((toast) => toast.description),
    [
      en.hooks.audioRecording.workspaceChanged.descriptionSaved,
      en.hooks.audioRecording.workspaceChanged.descriptionAudioSaved,
      en.hooks.audioRecording.workspaceChanged.description,
    ]
  );
});
