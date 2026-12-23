const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { installInteractiveDom, findElement } = require("../lib/interactiveDom");

const MOCKS = {
  "react-i18next": `
    const t = (key, values) => (values?.number ? key + " " + values.number : key);
    export const useTranslation = () => ({ t, i18n: { language: "en" } });
    export const initReactI18next = { type: "3rdParty", init() {} };
  `,
  "/ui/HotkeyListInput": `
    export const HotkeyListInput = (props) => {
      (globalThis.__hotkeyInputs ??= {})[props.ariaLabel] = props;
      return null;
    };
  `,
  "/ui/LanguageSelector": `
    export default () => null;
  `,
  "/LanguageProfileModels": `
    export const LanguageProfileTranscriptionModel = () => null;
    export const LanguageProfileCleanupModel = () => null;
  `,
  "/hooks/useHotkeyModeInfo": `
    export const useHotkeyModeInfo = () => globalThis.__hotkeyModeInfo;
  `,
};

const click = (element) =>
  element.dispatchEvent({
    type: "click",
    bubbles: true,
    button: 0,
    preventDefault() {},
    stopPropagation() {
      this.cancelBubble = true;
    },
  });

const byLabel = (root, label) =>
  findElement(root, (element) => element.getAttribute?.("aria-label") === label);
const button = (root, text) =>
  findElement(root, (element) => element.tagName === "BUTTON" && element.textContent === text);

async function renderModes(t, { electronAPI = {}, native = false } = {}) {
  let root = null;
  globalThis.__hotkeyInputs = {};
  globalThis.__hotkeyModeInfo = { isUsingNativeShortcut: native };
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__hotkeyInputs;
    delete globalThis.__hotkeyModeInfo;
  });
  installBrowserGlobals(t, { window: { electronAPI } });
  const container = installInteractiveDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-modes-section-test-",
    noExternal: ["react-i18next"],
    mockModules: MOCKS,
  });
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { default: ModesSection } = await vite.ssrLoadModule(
    "/components/settings/ModesSection.tsx"
  );
  const alerts = [];
  const confirms = [];
  root = createRoot(container);
  await React.act(async () =>
    root.render(
      React.createElement(ModesSection, {
        showAlertDialog: (options) => alerts.push(options),
        showConfirmDialog: (options) => confirms.push(options),
      })
    )
  );
  const act = (run) => React.act(async () => run());
  return { container, store: useSettingsStore, alerts, confirms, act };
}

test("adding a mode opens it, and its toggles start from today's choices", async (t) => {
  const { container, store, act } = await renderModes(t);
  assert.equal(store.getState().languageProfiles.length, 1);

  await act(() => click(button(container, "languageProfiles.add")));
  const added = () => store.getState().languageProfiles[1];
  assert.equal(added().name, "languageProfiles.numberedName 2");
  assert.equal(store.getState().activeLanguageProfileId, "default", "adding does not switch");

  await act(() => click(byLabel(container, "languageProfiles.prompt.label")));
  assert.ok(added().cleanupPrompt.length > 100, "the prompt starts from the current one");
  await act(() => click(byLabel(container, "languageProfiles.speechModel.label")));
  assert.equal(added().transcription.whisperModel, store.getState().whisperModel);
  await act(() => click(byLabel(container, "languageProfiles.speechModel.label")));
  assert.equal(added().transcription, null);
});

test("the only mode can't be deleted; another one goes after a confirmation", async (t) => {
  const { container, store, confirms, act } = await renderModes(t);
  const open = (id) =>
    findElement(container, (e) => e.getAttribute?.("data-mode-id") === id).querySelector("button");
  await act(() => click(open("default")));
  assert.equal(button(container, "languageProfiles.delete.action"), null);

  await act(() => store.getState().addLanguageProfile({ name: "Czech" }));
  await act(() => click(button(container, "languageProfiles.delete.action")));
  assert.equal(store.getState().languageProfiles.length, 2, "nothing goes before the yes");
  await act(() => confirms[0].onConfirm());
  assert.deepEqual(
    store.getState().languageProfiles.map((mode) => mode.name),
    ["Czech"]
  );
  assert.equal(
    store.getState().activeLanguageProfileId,
    store.getState().languageProfiles[0].id,
    "the active mode moves on"
  );
});

test("a mode's hotkey is refused when another slot or mode has it", async (t) => {
  const { store, alerts, act } = await renderModes(t, {
    electronAPI: {
      updateLanguageProfileHotkey: async ({ hotkey }) =>
        hotkey === "F9" ? { success: false, message: "taken" } : { success: true },
    },
  });
  await act(() => {
    store.setState({ dictationKey: "F8" });
    store.getState().addLanguageProfile({ name: "Czech", hotkey: "F7" });
  });
  const cycle = () => globalThis.__hotkeyInputs["languageProfiles.cycleHotkey.title"];
  assert.equal(cycle().validate("F8"), "hotkey.errors.slotConflict");
  assert.equal(cycle().validate("F7"), "hotkey.errors.slotConflict");
  assert.equal(cycle().validate("F6"), null);

  let saved;
  await act(async () => {
    saved = await store.getState().setLanguageProfileHotkey("default", "F9");
  });
  assert.deepEqual(saved, { success: false, message: "taken" });
  assert.equal(store.getState().languageProfiles[0].hotkey, "");
  assert.equal(alerts.length, 0);
});

test("a desktop that registers shortcuts itself gets no mode hotkeys", async (t) => {
  const { container } = await renderModes(t, { native: true });
  assert.equal(globalThis.__hotkeyInputs["languageProfiles.cycleHotkey.title"].disabled, true);
  assert.ok(findElement(container, (e) => e.textContent === "hotkey.errors.modeHotkeyUnsupported"));
});
