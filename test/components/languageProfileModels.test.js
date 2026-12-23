const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { installInteractiveDom } = require("../lib/interactiveDom");

const capture = (name) => `
  export default (props) => { (globalThis.__modelPickers ??= {}).${name} = props; return null; };
`;
const MOCKS = {
  "react-i18next": `
    export const useTranslation = () => ({ t: (key) => key, i18n: { language: "en" } });
    export const initReactI18next = { type: "3rdParty", init() {} };
  `,
  "/TranscriptionModelPicker": capture("speech"),
  "/ReasoningModelSelector": capture("cleanup"),
};

async function mountModels(t) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__modelPickers;
  });
  installBrowserGlobals(t, { window: { electronAPI: {} } });
  const container = installInteractiveDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-language-profile-models-test-",
    noExternal: ["react-i18next"],
    mockModules: MOCKS,
  });
  const { useSettingsStore: store } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { seedCleanup, seedTranscription } = await vite.ssrLoadModule("/utils/languageProfiles.ts");
  const models = await vite.ssrLoadModule("/components/settings/LanguageProfileModels.tsx");
  store.setState({ useLocalWhisper: true, transcriptionMode: "local", whisperModel: "base" });
  store.getState().updateLanguageProfile("default", {
    transcription: seedTranscription(store.getState()),
    cleanup: seedCleanup(store.getState()),
  });
  const mode = () => store.getState().languageProfiles[0];
  const Models = () => {
    const [profile] = store((settings) => settings.languageProfiles);
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(models.LanguageProfileTranscriptionModel, {
        profileId: profile.id,
        model: profile.transcription,
        language: "cs",
      }),
      React.createElement(models.LanguageProfileCleanupModel, {
        profileId: profile.id,
        model: profile.cleanup,
      })
    );
  };
  root = createRoot(container);
  await React.act(async () => root.render(React.createElement(Models)));
  return { store, mode, act: (run) => React.act(async () => run()) };
}

test("a mode's picks are saved in the mode and leave Settings alone", async (t) => {
  const { store, mode, act } = await mountModels(t);
  const settingsOf = () => {
    const { languageProfiles, ...settings } = store.getState();
    return JSON.stringify(settings);
  };
  const before = settingsOf();
  const { speech, cleanup } = globalThis.__modelPickers;

  // A provider and its model arrive one after the other, before any render.
  await act(() => {
    speech.onLocalProviderSelect("nvidia");
    speech.onLocalModelSelect("parakeet-tdt-0.6b-v3", "nvidia");
    cleanup.setLocalReasoningProvider("groq");
    cleanup.setReasoningModel("some-model");
  });
  assert.equal(mode().transcription.localTranscriptionProvider, "nvidia");
  assert.equal(mode().transcription.parakeetModel, "parakeet-tdt-0.6b-v3");
  assert.equal(mode().cleanup.cleanupProvider, "groq");
  assert.equal(mode().cleanup.cleanupModel, "some-model");

  await act(() => speech.selectionTarget.switchCloudProvider("openai"));
  assert.equal(mode().transcription.cloudTranscriptionProvider, "openai");
  assert.ok(mode().transcription.cloudTranscriptionModel, "a provider comes with its default");
  assert.equal(settingsOf(), before);
});

test("a finished download is compared with the mode's own choice", async (t) => {
  const { store, act } = await mountModels(t);
  const { selectionTarget } = globalThis.__modelPickers.speech;
  const before = JSON.stringify(selectionTarget.readSelection());
  assert.equal(selectionTarget.readSelection().mode, "local");
  assert.equal(selectionTarget.language, "cs");

  await act(() => store.setState({ whisperModel: "large" }));
  assert.equal(JSON.stringify(selectionTarget.readSelection()), before);
  await act(() => globalThis.__modelPickers.speech.onLocalModelSelect("small", "whisper"));
  assert.notEqual(JSON.stringify(selectionTarget.readSelection()), before);
});
