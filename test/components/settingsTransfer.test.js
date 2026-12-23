const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { installInteractiveDom } = require("../lib/interactiveDom");

const MOCKS = {
  "react-i18next": `
    const t = (key, values) => (values ? key + JSON.stringify(values) : key);
    export const useTranslation = () => ({ t, i18n: { language: "en" } });
    export const initReactI18next = { type: "3rdParty", init() {} };
  `,
  "/ui/useToast": `
    export const useToast = () => ({ toast: (shown) => globalThis.__toasts.push(shown) });
  `,
  "/ui/dialog": `
    export const ConfirmDialog = (props) => {
      globalThis.__confirm = props;
      return props.open ? props.children : null;
    };
  `,
};

const press = (element) =>
  element.dispatchEvent({
    type: "click",
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    preventDefault() {},
    stopPropagation() {},
  });

async function mountTransfer(t, api) {
  let root = null;
  globalThis.__toasts = [];
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
    delete globalThis.__toasts;
    delete globalThis.__confirm;
  });
  const calls = { exported: null, staged: null, relaunched: 0 };
  const electronAPI = {
    getPlatform: () => "darwin",
    getDictionary: async () => ["Kept"],
    getSnippets: async () => [],
    getActions: async () => [],
    getMainSettings: async () => ({ dictationKey: "Control+Alt+D" }),
    getModelRegistryUpdates: async () => true,
    getAppVersion: async () => ({ version: "1.0.0" }),
    listWhisperModels: async () => ({ models: [] }),
    listParakeetModels: async () => ({ models: [] }),
    modelGetAll: async () => [],
    exportSettingsFile: async (content) => {
      calls.exported = content;
      return { success: true };
    },
    stageSettingsImport: async (plan, notices) => {
      calls.staged = { plan, notices };
      return { success: true };
    },
    relaunchApp: async () => {
      calls.relaunched += 1;
    },
    ...api,
  };
  installBrowserGlobals(t, { window: { electronAPI } });
  const container = installInteractiveDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-settings-transfer-test-",
    noExternal: ["react-i18next"],
    mockModules: MOCKS,
  });
  const { SettingsTransfer } = await vite.ssrLoadModule(
    "/components/settings/SettingsTransfer.tsx"
  );
  const { useMeetingRecordingStore } = await vite.ssrLoadModule("/stores/meetingRecordingStore.ts");
  root = createRoot(container);
  await React.act(async () => root.render(React.createElement(SettingsTransfer)));
  const button = (name) =>
    [...container.querySelectorAll("button")].find((it) =>
      it.textContent.includes(`settingsPage.transfer.${name}`)
    );
  return {
    calls,
    container,
    button,
    recording: (isRecording) =>
      React.act(async () => useMeetingRecordingStore.setState({ isRecording })),
    click: (name) => React.act(async () => press(button(name))),
    confirm: () => React.act(async () => globalThis.__confirm.onConfirm()),
  };
}

test("an import is only staged once confirmed, and the confirmation names servers and models", async (t) => {
  let content = "";
  const { calls, container, click, confirm } = await mountTransfer(t, {
    openSettingsFile: async () => ({ success: true, content }),
  });
  await click("export");
  const file = JSON.parse(calls.exported);
  file.settings.cleanupCloudBaseUrl = "https://llm.example.com/v1";
  file.settings.whisperModel = "turbo";
  file.settings.useLocalWhisper = true;
  file.settings.transcriptionMode = "local";
  file.settings.localTranscriptionProvider = "whisper";
  file.dictionary = ["Kept", "New"];
  content = JSON.stringify(file);

  await click("import");
  assert.equal(calls.staged, null);
  assert.match(container.textContent, /https:\/\/llm\.example\.com\/v1/);
  assert.match(container.textContent, /missingModels\{"models":"[^"]*Turbo/);
  assert.match(container.textContent, /counts\{"added":1,"present":1\}/);

  await confirm();
  assert.equal(calls.relaunched, 1);
  assert.equal(calls.staged.plan.storage.cleanupCloudBaseUrl, "https://llm.example.com/v1");
  assert.deepEqual(calls.staged.notices.missingModels, ["Turbo"]);
});

test("a refused file says why and nothing is staged", async (t) => {
  let content = "";
  const { calls, click } = await mountTransfer(t, {
    openSettingsFile: async () => ({ success: true, content }),
  });
  await click("export");
  const newer = JSON.stringify({ ...JSON.parse(calls.exported), formatVersion: 99 });
  for (const [text, reason] of [
    ["{", "notJson"],
    ['{"name":"x"}', "notSettings"],
    [newer, "newerVersion"],
  ]) {
    content = text;
    await click("import");
    const { description } = globalThis.__toasts.at(-1);
    assert.match(description, new RegExp(`errors\\.${reason}`));
    assert.match(description, /transfer\.unchanged/);
    assert.equal(globalThis.__confirm.open, false);
  }
  assert.equal(calls.staged, null);
});

test("no import starts while a meeting records, even one already being confirmed", async (t) => {
  let content = "";
  const { calls, button, click, confirm, recording } = await mountTransfer(t, {
    openSettingsFile: async () => ({ success: true, content }),
  });
  await click("export");
  content = calls.exported;
  await click("import");
  await recording(true);
  assert.notEqual(button("import").getAttribute("disabled"), null);
  await confirm();
  assert.equal(calls.staged, null);
  assert.equal(calls.relaunched, 0);
});
