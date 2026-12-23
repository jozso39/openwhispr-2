const test = require("node:test");
const assert = require("node:assert/strict");

let modes;
test.before(async () => {
  modes = await import("../../src/utils/languageProfiles.ts");
});

const SETTINGS = {
  preferredLanguage: "cs",
  customPrompts: { cleanup: "", translate: "t" },
  transcriptionMode: "local",
  useLocalWhisper: true,
  localTranscriptionProvider: "whisper",
  whisperModel: "turbo",
  parakeetModel: "",
  cohereModel: "",
  cloudTranscriptionMode: "byok",
  cloudTranscriptionProvider: "openai",
  cloudTranscriptionModel: "gpt-4o-transcribe",
  cloudTranscriptionBaseUrl: "",
  useCleanupModel: false,
  cleanupMode: "local",
  cleanupProvider: "qwen",
  cleanupModel: "qwen-a",
  cleanupCloudBaseUrl: "",
  cleanupDisableThinking: true,
  cleanupReasoningEffort: "",
};

const own = (over) => ({ ...modes.seedTranscription(SETTINGS), ...over });
const ownCleanup = (over) => ({ ...modes.seedCleanup(SETTINGS), ...over });
const named = (profile) => profile.name || "Mode 1";

test("with nothing stored there is one mode, and it leaves the settings object untouched", () => {
  const [profile, ...rest] = modes.normalizeLanguageProfiles([]);
  assert.equal(rest.length, 0);
  assert.equal(profile.id, modes.DEFAULT_LANGUAGE_PROFILE_ID);
  assert.equal(modes.applyLanguageProfile(SETTINGS, profile), SETTINGS);
  assert.equal(modes.applyLanguageProfile(SETTINGS, null), SETTINGS);
  assert.equal(modes.fixedLanguageOf(profile), undefined);
});

test("a mode overrides only what it sets, and never the settings themselves", () => {
  const before = structuredClone(SETTINGS);
  const profile = modes.createLanguageProfile("en", {
    language: "en",
    cleanupPrompt: "Tidy.",
    transcription: own({ localTranscriptionProvider: "nvidia", parakeetModel: "p1" }),
  });
  const applied = modes.applyLanguageProfile(SETTINGS, profile);
  assert.equal(applied.preferredLanguage, "en");
  assert.deepEqual(applied.customPrompts, { cleanup: "Tidy.", translate: "t" });
  assert.equal(applied.localTranscriptionProvider, "nvidia");
  assert.equal(applied.parakeetModel, "p1");
  assert.equal(applied.cleanupModel, "qwen-a");
  assert.equal(applied.useCleanupModel, false);
  assert.deepEqual(SETTINGS, before);
});

test("a mode's own cleanup model turns cleanup on for that mode", () => {
  const profile = modes.createLanguageProfile("a", {
    cleanup: ownCleanup({ cleanupModel: "qwen-b" }),
  });
  const applied = modes.applyLanguageProfile(SETTINGS, profile);
  assert.equal(applied.useCleanupModel, true);
  assert.equal(applied.cleanupModel, "qwen-b");
});

test("its own model switched on but not picked follows Settings", () => {
  const profile = modes.createLanguageProfile("a", {
    transcription: own({ whisperModel: "" }),
    cleanup: ownCleanup({ cleanupModel: "" }),
  });
  assert.equal(modes.applyLanguageProfile(SETTINGS, profile), SETTINGS);
});

test("only a named language beats detection", () => {
  const fixed = (language) => modes.fixedLanguageOf(modes.createLanguageProfile("a", { language }));
  assert.equal(fixed("sk"), "sk");
  assert.equal(fixed("auto"), undefined);
  assert.equal(fixed(null), undefined);
  assert.equal(modes.fixedLanguageOf(null), undefined);
});

test("reading stored modes drops unknown fields, duplicates and broken entries", () => {
  const profiles = modes.normalizeLanguageProfiles([
    { id: "a", name: "A", apiKey: "sk-secret", transcription: { whisperModel: "w", token: "x" } },
    { id: "a", name: "again" },
    { name: "no id" },
    null,
    { id: "b", language: "", cleanup: "nonsense" },
  ]);
  assert.deepEqual(
    profiles.map((profile) => profile.id),
    ["a", "b"]
  );
  assert.ok(!JSON.stringify(profiles).includes("secret"));
  assert.ok(!("token" in profiles[0].transcription));
  assert.equal(profiles[1].language, null);
  assert.equal(profiles[1].cleanup, null);
  assert.deepEqual(modes.normalizeLanguageProfiles(profiles), profiles);
});

test("the switch hotkey goes round the list, also from a mode that is gone", () => {
  const profiles = ["a", "b", "c"].map((id) => modes.createLanguageProfile(id));
  assert.equal(modes.nextLanguageProfile(profiles, "a").id, "b");
  assert.equal(modes.nextLanguageProfile(profiles, "c").id, "a");
  assert.equal(modes.nextLanguageProfile(profiles, "gone").id, "b");
  assert.equal(modes.nextLanguageProfile(profiles.slice(0, 1), "a").id, "a");
});

test("pill labels are short and never alike", () => {
  const labels = (...names) => {
    const profiles = names.map((name, i) => modes.createLanguageProfile(String(i), { name }));
    return profiles.map((profile) => modes.languageProfileLabel(profiles, profile.id, named));
  };
  assert.deepEqual(labels("Czech", "English"), ["CZE", "ENG"]);
  assert.deepEqual(labels("Czech mail", "čeština"), ["CM", "ČEŠ"]);
  assert.deepEqual(labels("🇨🇿 Čeština", "👨‍👩‍👧"), ["🇨🇿Č", "👨‍👩‍👧"]);
  assert.deepEqual(labels("Czech", "Czechia"), ["CZ1", "CZ2"]);
  assert.deepEqual(labels("", "Mode 2"), ["M1", "M2"]);
  assert.equal(modes.languageProfileLabel([], "x", named), "");
});

test("a self-hosted cleanup in Settings is not copied into a mode", () => {
  const seeded = modes.seedCleanup({ ...SETTINGS, cleanupMode: "self-hosted" });
  assert.equal(seeded.cleanupModel, "");
  assert.equal(modes.seedCleanup(SETTINGS).cleanupModel, "qwen-a");
});

test("a deleted speech model leaves only the modes that chose it", () => {
  const profiles = [
    modes.createLanguageProfile("a", { transcription: own({ whisperModel: "w1" }) }),
    modes.createLanguageProfile("b", { transcription: own({ whisperModel: "w2" }) }),
    modes.createLanguageProfile("c"),
  ];
  const [a, b, c] = modes.withoutLocalSpeechModel(profiles, (id) => id === "w1");
  assert.equal(a.transcription.whisperModel, "");
  assert.equal(modes.hasOwnTranscriptionModel(a), false);
  assert.equal(b, profiles[1]);
  assert.equal(c, profiles[2]);
});

test("a mode's model can be read and written by its selection key", () => {
  const profiles = [
    modes.createLanguageProfile("a/b", { cleanup: ownCleanup({ cleanupModel: "old" }) }),
    modes.createLanguageProfile("c"),
  ];
  const [{ model }] = modes.languageProfileCleanupKeys(profiles);
  assert.equal(modes.languageProfileSelections(profiles)[model], "old");
  const selection = modes.parseLanguageProfileSelectionKey(model);
  assert.deepEqual(selection, { id: "a/b", key: "cleanupModel" });
  const [changed, untouched] = modes.withLanguageProfileSelection(profiles, selection, "new");
  assert.equal(changed.cleanup.cleanupModel, "new");
  assert.equal(untouched, profiles[1]);
  assert.equal(modes.parseLanguageProfileSelectionKey("cleanupModel"), null);
});

test("history shows the mode and language only once there is a choice of modes", () => {
  const { createLanguageProfile, dictationModeDetails } = modes;
  const nameOf = (profile) => profile.name || "Default";
  const one = [createLanguageProfile("default")];
  const two = [...one, createLanguageProfile("en", { name: "English" })];
  const row = { language_profile_id: "default", language_profile_name: "Default", language: "sk" };
  assert.deepEqual(dictationModeDetails(row, one, nameOf), []);
  assert.deepEqual(dictationModeDetails(row, two, nameOf), ["Default", "Slovak"]);
  assert.deepEqual(
    dictationModeDetails(row, two, () => "Slovak"),
    ["Slovak"]
  );
  assert.deepEqual(
    dictationModeDetails(
      { language_profile_id: "gone", language_profile_name: "Old" },
      one,
      nameOf
    ),
    ["Old"]
  );
  assert.deepEqual(dictationModeDetails({ language: "sk" }, two, nameOf), []);
});
