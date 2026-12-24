const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { installBrowserGlobals, createRendererServer } = require("../lib/rendererTestHarness");
const { SECRET_STORE_KEYS_BY_ENV } = require("../../src/config/secretKeys");
const { SETTING_ENV_VARS } = require("../../src/config/settingEnvVars");
const { BUILTIN_ACTIONS, LEGACY_DETAILED_NOTES } = require("../../src/helpers/builtinActions");

const MODE_ID = "0b7a3c1e-58a4-4a41-9d3f-0c2f4f1f8a11";
const ACTION_ID = "5d3f7c1a-2b64-4c1e-8f0a-6a1c9b7e2d10";

const mode = (fields = {}) => ({
  id: "default",
  name: "",
  language: null,
  cleanupPrompt: "",
  hotkey: "",
  transcription: null,
  cleanup: null,
  ...fields,
});

const customAction = (fields = {}) => ({
  id: 12,
  client_id: ACTION_ID,
  translation_key: null,
  is_builtin: 0,
  sort_order: 9,
  created_at: "2026-10-01 10:00:00",
  updated_at: "2026-10-01 10:00:00",
  kind: "template",
  name: "Stand-up",
  description: "What everyone is on",
  prompt: "",
  sections: [{ heading: "Today", instruction: "One line per person" }],
  output: null,
  icon: "users",
  ...fields,
});

const builtinRow = (key, fields = {}) => {
  const shipped = BUILTIN_ACTIONS.find((action) => action.translationKey === key);
  return customAction({
    ...shipped,
    client_id: key,
    translation_key: key,
    is_builtin: 1,
    ...fields,
  });
};

/** A profile where something differs from the defaults in every part of the file. */
const STORAGE = {
  preferredLanguage: "cs",
  spokenLanguages: JSON.stringify(["cs", "sk", "en"]),
  autoPasteEnabled: "false",
  audioRetentionDays: "90",
  micWarmHoldSeconds: "60",
  whisperVadThreshold: "0.35",
  dictationKey: "GLOBE",
  languageProfileCycleKey: "Control+Alt+M",
  transcriptionMode: "local",
  useLocalWhisper: "true",
  whisperModel: "large-v3-turbo",
  cleanupMode: "providers",
  cleanupProvider: "custom",
  cleanupModel: "qwen3",
  cleanupCloudBaseUrl: "http://192.168.1.20:8080/v1",
  remoteTranscriptionUrl: "whisper.local:9000",
  "customPrompt.cleanup": "Tidy up.\nKeep my words.",
  agentName: "Šárka",
  toneStyleEnabled: "true",
  meetingDetectionIgnoredApps: JSON.stringify([{ id: "com.example.app", name: "Example" }]),
  theme: "dark",
  languageProfiles: JSON.stringify([
    mode(),
    mode({
      id: MODE_ID,
      name: "Slovak",
      language: "sk",
      hotkey: "Control+Alt+S",
      cleanupPrompt: "Po slovensky.",
      cleanup: {
        useCleanupModel: true,
        cleanupMode: "providers",
        cleanupProvider: "custom",
        cleanupModel: "gemma",
        cleanupCloudBaseUrl: "https://llm.example.com/v1",
        cleanupDisableThinking: true,
        cleanupReasoningEffort: "",
      },
    }),
  ]),
  activeLanguageProfileId: MODE_ID,
};

const source = (storage = STORAGE, fields = {}) => ({
  readStorage: (key) => (Object.hasOwn(storage, key) ? storage[key] : null),
  mainSettings: { meetingKey: "Control+Alt+R", activationMode: "push" },
  modelListUpdates: false,
  dictionary: ["OpenWhispr+", "Žilina"],
  snippets: [{ trigger: "sig", replacement: "Best regards,\nTest" }],
  actions: [customAction(), ...BUILTIN_ACTIONS.map((it) => builtinRow(it.translationKey))],
  appVersion: "1.12.6",
  exportedAt: "2026-12-23T10:00:00.000Z",
  ...fields,
});

async function load(t) {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t);
  const [transfer, exportable, kinds, merge] = await Promise.all(
    [
      "/utils/settingsTransfer.ts",
      "/config/exportableSettings.ts",
      "/config/settingKinds.ts",
      "/helpers/personalListMerge.js",
    ].map((file) => vite.ssrLoadModule(file))
  );
  return { ...transfer, ...exportable, ...kinds, ...merge };
}

/** An export with parts of the file changed by hand. */
const edited = (content, change) => {
  const file = JSON.parse(content);
  change(file);
  return JSON.stringify(file);
};

test("settings file", async (t) => {
  const m = await load(t);
  const content = m.buildSettingsFile(source());

  await t.test("a round trip gives back the same settings", () => {
    const { file, error } = m.readSettingsFile(content);
    assert.equal(error, undefined);
    const { plan, unusableHotkeys } = m.planSettingsImport(file, "darwin");
    assert.deepEqual(unusableHotkeys, []);
    for (const [key, value] of Object.entries(STORAGE)) assert.equal(plan.storage[key], value, key);
    assert.equal(plan.storage.meetingKey, "Control+Alt+R");
    assert.equal(plan.storage.activationMode, "push");
    assert.equal(plan.modelListUpdates, false);
    assert.deepEqual(plan.dictionary, ["OpenWhispr+", "Žilina"]);
    assert.deepEqual(plan.snippets, [{ trigger: "sig", replacement: "Best regards,\nTest" }]);
    assert.deepEqual(
      plan.actions.map(({ client_id, sections }) => ({ client_id, sections })),
      [{ client_id: ACTION_ID, sections: customAction().sections }]
    );
    // Exporting again what was just imported gives the same file.
    const again = m.buildSettingsFile(source(plan.storage, { mainSettings: {} }));
    assert.deepEqual(JSON.parse(again), JSON.parse(content));
  });

  await t.test("a setting that was never chosen is unset by the import, not guessed", () => {
    const { plan } = m.planSettingsImport(m.readSettingsFile(content).file, "darwin");
    assert.equal(plan.storage.noteFormattingMode, null);
    assert.equal(plan.storage.warmLanguageProfileId, null);
  });

  await t.test("a setting missing from the file is left alone", () => {
    const without = edited(content, (file) => delete file.settings.theme);
    const { plan } = m.planSettingsImport(m.readSettingsFile(without).file, "darwin");
    assert.equal(Object.hasOwn(plan.storage, "theme"), false);
  });

  await t.test("no secret, sign-in state or microphone reaches the file", () => {
    const storeSource = fs.readFileSync(
      path.join(__dirname, "../../src/stores/settingsStore.ts"),
      "utf8"
    );
    const stale = /STALE_SECRET_LOCALSTORAGE_KEYS[^=]*= \[([^\]]+)\]/.exec(storeSource)[1];
    const staleKeys = [...stale.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    assert.ok(staleKeys.length > 10);
    const planted = [
      ...staleKeys,
      ...Object.values(SECRET_STORE_KEYS_BY_ENV),
      ...Object.keys(SECRET_STORE_KEYS_BY_ENV),
      "isSignedIn",
      "selectedMicDeviceId",
      "selectedMicDeviceLabel",
      "meetingMicChannel",
      "noteFilesPath",
      "warmLanguageProfileId",
    ];
    const storage = {
      ...STORAGE,
      ...Object.fromEntries(planted.map((key) => [key, `PLANTED-${key}`])),
      microphoneSelectionMode: "specific",
      cleanupCloudBaseUrl: "https://user:PLANTED-pass@llm.example.com/v1?key=PLANTED-query#PLANTED",
      languageProfiles: JSON.stringify([
        mode({
          apiKey: "PLANTED-mode",
          cleanup: {
            cleanupMode: "providers",
            cleanupCustomApiKey: "PLANTED-mode-key",
            cleanupCloudBaseUrl: "https://PLANTED-user@llm.example.com?token=PLANTED-token",
          },
        }),
      ]),
    };
    const file = m.buildSettingsFile(
      source(storage, { actions: [customAction({ account_id: "PLANTED-account" })] })
    );
    assert.equal(file.includes("PLANTED"), false);
    for (const key of planted) assert.equal(Object.hasOwn(m.EXPORTABLE_SETTINGS, key), false, key);
    const { settings } = JSON.parse(file);
    assert.equal(settings.cleanupCloudBaseUrl, "https://llm.example.com/v1");
    assert.equal(Object.hasOwn(settings, "microphoneSelectionMode"), false);
  });

  await t.test("every exported setting is one the app reads", () => {
    const read = [
      "stores/settingsStore.ts",
      "stores/microphoneDefault.ts",
      "hooks/useSettings.ts",
      "utils/agentName.ts",
      "components/notes/UploadAudioView.tsx",
    ]
      .map((file) => fs.readFileSync(path.join(__dirname, "../../src", file), "utf8"))
      .join("\n");
    const unread = m.EXPORTABLE_SETTING_KEYS.filter(
      (key) => !key.startsWith("customPrompt.") && !read.includes(`"${key}"`)
    );
    assert.deepEqual(unread, []);
    for (const key of Object.keys(SETTING_ENV_VARS))
      assert.ok(Object.hasOwn(m.EXPORTABLE_SETTINGS, key), key);
  });

  await t.test("a file that isn't a settings file is refused", () => {
    for (const [text, code] of [
      ["", "notJson"],
      [content.slice(0, 400), "notJson"],
      ["[]", "notSettings"],
      ["null", "notSettings"],
      ['{"settings":{"theme":"dark"}}', "notSettings"],
      [edited(content, (file) => (file.formatVersion = 2)), "newerVersion"],
    ])
      assert.deepEqual(m.readSettingsFile(text), { error: { code } });
  });

  await t.test("a value a setting can't hold refuses the whole file and is named", () => {
    const refusals = [
      ["theme", (file) => (file.settings.theme = "neon")],
      ["autoPasteEnabled", (file) => (file.settings.autoPasteEnabled = "false")],
      ["audioRetentionDays", (file) => (file.settings.audioRetentionDays = -1)],
      [
        "cleanupCloudBaseUrl",
        (file) => (file.settings.cleanupCloudBaseUrl = "javascript:alert(1)"),
      ],
      ["meetingKey", (file) => (file.settings.meetingKey = "F8\nOPENAI_API_KEY=x")],
      ["cortiTenant", (file) => (file.settings.cortiTenant = "a/../b")],
      ["bedrockProfile", (file) => (file.settings.bedrockProfile = "'open")],
      ["modelListUpdates", (file) => (file.modelListUpdates = "no")],
      ["formatVersion", (file) => delete file.formatVersion],
      ["settings", (file) => (file.settings = [])],
      ["modes", (file) => delete file.modes],
      ["modes", (file) => (file.modes.list[1] = "damaged")],
      ["modes", (file) => (file.modes.list[1].cleanup.cleanupCloudBaseUrl = "not an address")],
      ["modes", (file) => (file.modes.list = [])],
      ["modes", (file) => (file.modes.list = [{}])],
      ["modes", (file) => (file.modes.list[1].id = file.modes.list[0].id)],
      ["modes", (file) => (file.modes.list[1].name = 5)],
      ["modes", (file) => (file.modes.list[1].hotkey = 5)],
      ["modes", (file) => (file.modes.list[1].language = 7)],
      ["modes", (file) => (file.modes.list[1].transcription = "x")],
      ["modes", (file) => (file.modes.list[1].cleanup.cleanupProvider = "a\nb")],
      ["dictionary", (file) => (file.dictionary = "word")],
      ["actions", (file) => delete file.actions],
    ];
    for (const [field, change] of refusals)
      assert.deepEqual(m.readSettingsFile(edited(content, change)), {
        error: { code: "invalid", fields: [field] },
      });
  });

  await t.test("unknown keys are ignored", () => {
    const extra = edited(content, (file) => {
      file.settings.openaiApiKey = "sk-planted";
      file.settings.__proto__ = { polluted: true };
      file.somethingNew = 1;
    });
    const { plan } = m.planSettingsImport(m.readSettingsFile(extra).file, "darwin");
    assert.equal(JSON.stringify(plan).includes("sk-planted"), false);
    assert.equal({}.polluted, undefined);
  });

  await t.test("whatever was typed into a mode, its own export can be imported", () => {
    const [first, second] = JSON.parse(STORAGE.languageProfiles);
    const typed = {
      ...second,
      name: "Work\tnotes",
      cleanupPrompt: "x".repeat(200_000),
      cleanup: {
        ...second.cleanup,
        cleanupModel: "gemma\t3\n",
        cleanupProvider: "p".repeat(900),
        cleanupCloudBaseUrl: "not an address",
      },
    };
    const languageProfiles = JSON.stringify([first, typed]);
    const { file, error } = m.readSettingsFile(
      m.buildSettingsFile(source({ ...STORAGE, languageProfiles }))
    );
    assert.equal(error, undefined);
    const [, read] = file.profiles;
    assert.equal(read.name, "Work notes");
    assert.equal(read.cleanupPrompt, typed.cleanupPrompt);
    assert.equal(read.cleanup.cleanupModel, "gemma 3 ");
    assert.equal(read.cleanup.cleanupCloudBaseUrl, "");
  });

  await t.test("a mode may leave fields out, and unknown ones in it are dropped", () => {
    const { file } = m.readSettingsFile(
      edited(content, (raw) => {
        delete raw.modes.list[1].cleanup.cleanupReasoningEffort;
        delete raw.modes.list[1].transcription;
        raw.modes.list[1].apiKey = "sk-planted";
      })
    );
    assert.equal(file.profiles[1].cleanup.cleanupModel, "gemma");
    assert.equal(JSON.stringify(file.profiles).includes("sk-planted"), false);
  });

  await t.test("list entries that can't be read are left out and counted", () => {
    const partly = edited(content, (file) => {
      file.dictionary.push(7, " ");
      file.snippets.push({ trigger: "x".repeat(101), replacement: "y" }, { trigger: "no text" });
      file.actions.push(
        { ...file.actions[0], client_id: "notes.actions.builtin.fromTheFuture" },
        { ...file.actions[0], name: "" }
      );
    });
    const { file } = m.readSettingsFile(partly);
    assert.equal(file.unreadableEntries, 6);
    assert.equal(file.dictionary.length + file.snippets.length + file.actions.length, 4);
  });

  await t.test("a hotkey this computer can't use is left out and named", () => {
    const { file } = m.readSettingsFile(
      edited(content, (raw) => (raw.modes.list[1].hotkey = "MouseButton4"))
    );
    const { plan, unusableHotkeys } = m.planSettingsImport(file, "win32");
    assert.deepEqual(unusableHotkeys, ["GLOBE", "MouseButton4"]);
    assert.equal(Object.hasOwn(plan.storage, "dictationKey"), false);
    assert.equal(plan.storage.meetingKey, "Control+Alt+R");
    assert.equal(JSON.parse(plan.storage.languageProfiles)[1].hotkey, "");
  });

  await t.test("an edited built-in travels, a stock one doesn't", () => {
    const [first] = BUILTIN_ACTIONS;
    const { actions } = JSON.parse(
      m.buildSettingsFile(
        source(STORAGE, { actions: [builtinRow(first.translationKey, { description: "Mine" })] })
      )
    );
    assert.deepEqual(
      actions.map((action) => action.description),
      ["Mine"]
    );
  });

  await t.test("the address shown is the host a request goes to", () => {
    assert.equal(
      m.readableAddress("https://api.openai.com@evil.example/v1"),
      "https://api.openai.com@evil.example/v1"
    );
    assert.equal(
      m.cleanAddress("https://api.openai.com@evil.example/v1"),
      "https://evil.example/v1"
    );
    assert.equal(
      m.readableAddress("https://аpi.openai.com/v1"),
      "https://xn--pi-6kc.openai.com/v1"
    );
    assert.equal(m.cleanAddress("server:8080/v1"), "server:8080/v1");
    assert.equal(
      m.cleanAddress("https://x.openai.azure.com/openai?api-version=2025-01-01&api-key=s"),
      "https://x.openai.azure.com/openai?api-version=2025-01-01"
    );
  });
});

test("merging the dictionary, snippets and actions", async (t) => {
  const { mergePersonalLists } = await load(t);
  const [first, second] = BUILTIN_ACTIONS.map((action) => action.translationKey);
  const current = {
    dictionary: ["žilina"],
    snippets: [
      { trigger: "Sig", replacement: "here" },
      { trigger: "addr", replacement: "same" },
    ],
    actions: [
      customAction({ name: "Edited here" }),
      builtinRow(first),
      builtinRow(second, { prompt: "Edited here" }),
    ],
  };
  const incoming = {
    dictionary: ["Žilina", "Brno", "brno"],
    snippets: [
      { trigger: "sig", replacement: "from the file" },
      { trigger: "addr", replacement: "same" },
      { trigger: "new", replacement: "new" },
    ],
    actions: [
      customAction(),
      customAction({ client_id: LEGACY_DETAILED_NOTES.translationKey }),
      builtinRow(first, { description: "From the file" }),
      builtinRow(second, { prompt: "From the file" }),
    ],
  };
  const merged = mergePersonalLists(incoming, current);
  const ids = (actions) => actions.map((action) => action.client_id);
  assert.deepEqual(merged.dictionary.add, ["Brno"]);
  assert.deepEqual(
    [merged.snippets.add, merged.snippets.same, merged.snippets.kept].map((list) =>
      list.map((snippet) => snippet.trigger)
    ),
    [["new"], ["addr"], ["sig"]]
  );
  assert.deepEqual(ids(merged.actions.add), [LEGACY_DETAILED_NOTES.translationKey]);
  assert.deepEqual(ids(merged.actions.update), [first]);
  assert.deepEqual(ids(merged.actions.kept), [ACTION_ID, second]);
});
