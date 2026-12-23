const assert = require("node:assert/strict");
const test = require("node:test");

const load = () => import("../../src/lib/settingsNav.ts");

test("the settings list has no account, plan or workspace section", async () => {
  const { SETTINGS_NAV } = await load();

  assert.deepEqual(
    SETTINGS_NAV.map((entry) => entry.id),
    [
      "general",
      "modes",
      "toneStyle",
      "hotkeys",
      "speechToText",
      "llms",
      "privacyData",
      "system",
      "help",
    ]
  );
});

test("Settings opens on General, also for a section that no longer exists", async () => {
  const { DEFAULT_SETTINGS_SECTION, resolveSettingsSection } = await load();

  assert.equal(DEFAULT_SETTINGS_SECTION, "general");
  for (const requested of [
    undefined,
    "",
    "noSuchSection",
    "account",
    "plansBilling",
    "workspace",
    "workspacePeople",
    "workspaceDeveloper",
  ]) {
    assert.equal(resolveSettingsSection(requested), "general", String(requested));
  }
});

test("every section and every alias resolves to a section in the list", async () => {
  const { SECTION_ALIASES, SETTINGS_NAV, resolveSettingsSection } = await load();

  for (const { id } of SETTINGS_NAV) assert.equal(resolveSettingsSection(id), id);
  for (const [alias, id] of Object.entries(SECTION_ALIASES)) {
    assert.equal(resolveSettingsSection(alias), id, alias);
  }
});

test("legacy AI aliases still resolve", async () => {
  const { resolveSettingsSection, LEGACY_SUB_TAB } = await load();

  assert.equal(resolveSettingsSection("agentMode"), "llms");
  assert.equal(resolveSettingsSection("transcription"), "speechToText");
  assert.equal(resolveSettingsSection("permissions"), "privacyData");
  assert.equal(LEGACY_SUB_TAB.agentMode, "chatIntelligence");
});

test("a meeting's refusal opens Speech-to-Text on its Note Recording tab", async () => {
  const nav = await load();
  const { isProviderSettingsTarget } = await import("../../src/helpers/providerHttpErrors.js");

  assert.equal(isProviderSettingsTarget("noteRecording"), true);
  assert.equal(nav.SECTION_ALIASES.noteRecording, "speechToText");
  assert.equal(nav.LEGACY_SUB_TAB.noteRecording, "noteRecording");
});

test("Get help is the last page, and old support links land on it", async () => {
  const { SETTINGS_NAV, resolveSettingsSection } = await load();

  assert.equal(SETTINGS_NAV.at(-1).id, "help");
  for (const requested of ["help", "support", "feedback"]) {
    assert.equal(resolveSettingsSection(requested), "help");
  }
});
