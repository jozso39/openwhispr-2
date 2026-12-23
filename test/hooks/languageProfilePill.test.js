const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const {
  createRendererServer,
  installBrowserGlobals,
  installHookDom,
} = require("../lib/rendererTestHarness");

async function mountPill(t) {
  const synced = [];
  let cycle = null;
  let shown = 0;
  let root = null;
  // Before the globals' own teardown: the tree still needs them to unmount.
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        syncLanguageProfileHotkeys: async (hotkeys) => synced.push(hotkeys),
        onCycleLanguageProfile: (callback) => {
          cycle = callback;
          return () => {};
        },
        showDictationPanel: async () => {
          shown += 1;
        },
      },
    },
  });
  const container = installHookDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-language-profile-pill-test-",
    noExternal: ["react-i18next"],
    mockModules: {
      "react-i18next": `
        const t = (key, values) => key + ":" + values?.mode;
        const i18n = { language: "en" };
        export const useTranslation = () => ({ t, i18n });
        export const initReactI18next = { type: "3rdParty", init() {} };
      `,
    },
  });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { useLanguageProfilePill } = await vite.ssrLoadModule("/hooks/useLanguageProfilePill.ts");
  let view;
  const Probe = (props) => {
    view = useLanguageProfilePill(props);
    return null;
  };
  root = createRoot(container);
  const render = (props) =>
    React.act(async () =>
      root.render(
        React.createElement(Probe, { isRecording: false, recordingProfileId: null, ...props })
      )
    );
  await render({});
  return {
    render,
    synced,
    store: useSettingsStore,
    view: () => view,
    shown: () => shown,
    pressSwitch: () => React.act(async () => cycle()),
    act: (run) => React.act(async () => run()),
  };
}

const CZECH = { name: "Czech", hotkey: "F7", language: "cs" };

test("one mode shows nothing; with two the pill names the active one", async (t) => {
  const { store, view, act } = await mountPill(t);
  assert.equal(view().modeLabel, "");
  await act(() => {
    store.getState().updateLanguageProfile("default", { name: "English" });
    store.getState().addLanguageProfile(CZECH);
  });
  assert.equal(view().modeLabel, "ENG");
});

test("a switch shows the pill and the new mode; a recording keeps its own label", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { store, view, act, render, pressSwitch, shown } = await mountPill(t);
  await act(() => {
    store.getState().updateLanguageProfile("default", { name: "English" });
    store.getState().addLanguageProfile(CZECH);
  });

  await pressSwitch();
  assert.deepEqual(view(), { modeLabel: "CZE", switchNotice: "Czech" });
  assert.equal(shown(), 1);
  await act(() => t.mock.timers.tick(2000));
  assert.equal(view().switchNotice, null);

  const recordingProfileId = store.getState().activeLanguageProfileId;
  await render({ isRecording: true, recordingProfileId });
  await pressSwitch();
  assert.deepEqual(view(), {
    modeLabel: "CZE",
    switchNotice: "languageProfiles.nextRecording:English",
  });
  await render({ isRecording: false, recordingProfileId });
  assert.equal(view().modeLabel, "ENG");

  await render({ isRecording: true, recordingProfileId: null });
  assert.equal(view().modeLabel, "", "the assistant and translation run in no mode");
});

test("main gets the modes' hotkeys at start-up and after each change of them", async (t) => {
  const { store, synced, act } = await mountPill(t);
  assert.equal(synced.length, 1);
  let id;
  await act(() => {
    id = store.getState().addLanguageProfile(CZECH);
  });
  assert.deepEqual(synced.at(-1).profiles[1], { id, name: "Czech", hotkey: "F7" });
  const count = synced.length;
  await act(() => store.getState().updateLanguageProfile(id, { cleanupPrompt: "Fix it" }));
  assert.equal(synced.length, count, "an edit that touches no hotkey is not sent");
});
