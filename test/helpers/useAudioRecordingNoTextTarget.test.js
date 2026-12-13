const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

const FAKE_AUDIO_MANAGER_SOURCE = `
export default class FakeAudioManager {
  constructor() {
    this.voiceAgentRequested = false;
    this.translationRequested = false;
    globalThis.__noTextTarget.manager = this;
  }
  getState() {
    return {};
  }
  setCallbacks(callbacks) {
    this.callbacks = callbacks;
  }
  async safePaste(text, options) {
    globalThis.__noTextTarget.pastes.push({ text, options });
    return globalThis.__noTextTarget.pasteOutcome;
  }
  async saveTranscription(...args) {
    globalThis.__noTextTarget.saves.push(args);
    return true;
  }
  shouldUseStreaming() {
    return false;
  }
  cleanup() {}
}
`;

const noopDispose = () => () => {};

async function mount(t, { settings = {}, pasteOutcome } = {}) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__noTextTarget;
  });
  const state = (globalThis.__noTextTarget = {
    pastes: [],
    saves: [],
    pasteOutcome,
    settings: {
      autoPasteEnabled: true,
      keepTranscriptionInClipboard: false,
      showCardWithoutTextField: true,
      showTranscriptionPreview: false,
      snippets: [],
      useLocalWhisper: false,
      pauseMediaOnDictation: false,
      voiceAgentScreenContext: false,
      ...settings,
    },
  });
  const clipboardWrites = [];
  const hiddenPreviews = [];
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
        dictationLifecycleStateChanged: async () => true,
        completeDictationPreview: () => {},
        hideDictationPreview: () => hiddenPreviews.push(true),
        setScreenContextEnabled: () => {},
        writeClipboard: async (text) => {
          clipboardWrites.push(text);
          return { success: true };
        },
      },
    },
  });
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-audio-recording-no-text-target-",
    noExternal: ["react-i18next"],
    mockModules: {
      "/helpers/audioManager": FAKE_AUDIO_MANAGER_SOURCE,
      "/stores/settingsStore": `export const getSettings = () => globalThis.__noTextTarget.settings;`,
      "/stores/policyStore": `export const usePolicyStore = { getState: () => ({}), subscribe: () => () => {} };`,
      "react-i18next": `export const useTranslation = () => ({ t: (key) => key });`,
    },
  });
  const { useAudioRecording } = await vite.ssrLoadModule("/hooks/useAudioRecording.js");

  const shown = [];
  const toasts = [];
  function Harness() {
    useAudioRecording((toast) => toasts.push(toast), {
      onDemoEvent: () => {},
      onShowTranscript: (text, options) => shown.push({ text, options }),
    });
    return null;
  }
  root = createRoot(container);
  await React.act(async () => root.render(React.createElement(Harness)));

  return {
    ...state,
    clipboardWrites,
    hiddenPreviews,
    shown,
    toasts,
    complete: (text = "Dictated with nothing focused") =>
      React.act(async () => {
        await state.manager.callbacks.onTranscriptionComplete({
          success: true,
          text,
          rawText: text,
          clientTranscriptionId: "client-1",
          source: "local",
        });
      }),
  };
}

const NOT_PASTED = { pasted: false, reason: "no-text-target" };

test("a dictation with no text field in focus shows the transcript card instead of an error", async (t) => {
  const h = await mount(t, { pasteOutcome: NOT_PASTED });

  await h.complete();

  assert.equal(h.pastes.length, 1);
  assert.equal(h.pastes[0].options.skipWithoutTextTarget, true);
  assert.deepEqual(h.shown, [
    {
      text: "Dictated with nothing focused",
      options: { notice: "hooks.audioRecording.noTextTarget.notice", hideAfterMs: 20000 },
    },
  ]);
  assert.deepEqual(h.toasts, [], "no error pill or toast");
  assert.deepEqual(h.clipboardWrites, [], "the clipboard is left to the Copy button");
  assert.deepEqual(h.hiddenPreviews, [], "the panel that carries the card is not hidden");
  assert.equal(h.saves.length, 1, "the dictation is still saved to history");
  assert.equal(h.saves[0][0], "Dictated with nothing focused");
});

test("keeping transcripts on the clipboard still applies when the paste is skipped", async (t) => {
  const h = await mount(t, {
    pasteOutcome: NOT_PASTED,
    settings: { keepTranscriptionInClipboard: true },
  });

  await h.complete();

  assert.deepEqual(h.clipboardWrites, ["Dictated with nothing focused"]);
  assert.equal(h.shown.length, 1);
});

test("with the setting off the paste is asked for unconditionally", async (t) => {
  const h = await mount(t, {
    pasteOutcome: { pasted: true },
    settings: { showCardWithoutTextField: false },
  });

  await h.complete();

  assert.equal(h.pastes[0].options.skipWithoutTextTarget, false);
  assert.deepEqual(h.shown, []);
});

test("a pasted dictation shows no card", async (t) => {
  const h = await mount(t, { pasteOutcome: { pasted: true } });

  await h.complete();

  assert.equal(h.pastes[0].options.skipWithoutTextTarget, true);
  assert.deepEqual(h.shown, []);
  assert.equal(h.hiddenPreviews.length, 1);
});
