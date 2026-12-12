const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// Prompts follow the language being spoken (the configured dictation language),
// then the UI language, then English. Czech and Slovak have a prompt set and no
// UI translation.

const LOCALES = path.join(__dirname, "..", "..", "src", "locales");
const readBundle = (locale) =>
  JSON.parse(fs.readFileSync(path.join(LOCALES, locale, "prompts.json"), "utf8"));
const EN = readBundle("en");
const CS = readBundle("cs");
const SK = readBundle("sk");

const load = async () => {
  const prompts = await import("../../src/config/prompts.ts");
  const { useSettingsStore } = await import("../../src/stores/settingsStore.ts");
  return { ...prompts, useSettingsStore };
};

// The settings store is shared across the file: pin what each test reads.
function withSettings(t, useSettingsStore, patch) {
  const previous = useSettingsStore.getState();
  const keys = Object.keys(patch);
  useSettingsStore.setState(patch);
  t.after(() =>
    useSettingsStore.setState(Object.fromEntries(keys.map((key) => [key, previous[key]])))
  );
}

const placeholders = (text) => [...text.matchAll(/\{\{\w+\}\}/g)].map((m) => m[0]).sort();

test("cs and sk prompt sets have exactly the en keys, placeholders and fixed tokens", () => {
  for (const [locale, bundle] of [
    ["cs", CS],
    ["sk", SK],
  ]) {
    assert.deepEqual(Object.keys(bundle), Object.keys(EN), `${locale} keys`);
    for (const key of Object.keys(EN)) {
      assert.equal(typeof bundle[key], "string", `${locale}/${key}`);
      assert.ok(bundle[key].trim(), `${locale}/${key} is empty`);
      assert.deepEqual(placeholders(bundle[key]), placeholders(EN[key]), `${locale}/${key}`);
    }
    assert.match(bundle.cleanupPrompt, /<transcript>/, `${locale} names the input tags`);
    assert.ok(bundle.dictionarySuffix.startsWith("\n\n"), `${locale} suffix spacing`);
    assert.ok(bundle.screenContextSuffix.startsWith("\n\n"), `${locale} suffix spacing`);
    // The shared assistant prompt stays English in every locale (repo rule).
    assert.equal(bundle.fullPrompt, EN.fullPrompt);
  }
  assert.match(CS.cleanupPrompt, /přepis/);
  assert.match(SK.cleanupPrompt, /prepis/);
  assert.doesNotMatch(SK.cleanupPrompt, /[ěřů]/, "Slovak carries no Czech-only letters");
});

test("the spoken language picks the prompt set, then the UI language, then English", async () => {
  const { resolvePromptLanguage } = await load();
  const pick = (input) => resolvePromptLanguage(input).promptLocale;

  assert.equal(pick({ language: "cs", uiLanguage: "en" }), "cs");
  assert.equal(pick({ language: "sk", uiLanguage: "de" }), "sk");
  assert.equal(pick({ language: "en", uiLanguage: "de" }), "en");
  assert.equal(pick({ language: "cs-CZ", uiLanguage: "en" }), "cs");
  assert.equal(pick({ language: "zh-TW", uiLanguage: "en" }), "zh-TW");
  // A language with no prompt set keeps the UI language's set.
  assert.equal(pick({ language: "pl", uiLanguage: "de" }), "de");
  // Auto-detect with nothing detected keeps today's behaviour: the UI language.
  assert.equal(pick({ language: "auto", uiLanguage: "de" }), "de");
  assert.equal(pick({ language: "auto", uiLanguage: undefined }), "en");
  // A detected language is used only when none is configured.
  assert.equal(pick({ language: "auto", detectedLanguage: "sk", uiLanguage: "en" }), "sk");
  assert.equal(pick({ language: "cs", detectedLanguage: "sk", uiLanguage: "en" }), "cs");

  assert.equal(resolvePromptLanguage({ language: "auto" }).spokenLanguage, undefined);
  assert.equal(resolvePromptLanguage({ language: "cs" }).spokenLanguage, "cs");
});

test("the language left out is the saved dictation language", async (t) => {
  const { resolvePromptLanguage, useSettingsStore } = await load();
  withSettings(t, useSettingsStore, { preferredLanguage: "sk" });
  assert.equal(resolvePromptLanguage({ uiLanguage: "en" }).promptLocale, "sk");
});

for (const [language, bundle, languageLine] of [
  ["cs", CS, /^LANGUAGE CONTEXT: The user's preferred language is Czech\./m],
  ["sk", SK, /^LANGUAGE CONTEXT: The user's preferred language is Slovak\./m],
  // English has no registry instruction of its own and gets the generic line.
  ["en", EN, /^LANGUAGE CONTEXT: The user's preferred language is set to "en"\./m],
]) {
  test(`the ${language} cleanup prompt is the ${language} set with the output-language line`, async (t) => {
    const { getCleanupSystemPrompt, useSettingsStore } = await load();
    withSettings(t, useSettingsStore, {
      customPrompts: { ...useSettingsStore.getState().customPrompts, cleanup: "" },
      customDictionary: ["Medevio"],
      snippets: [],
      sharedDictionaryHints: { space: [], workspace: [] },
    });

    // A German UI must not decide the set when the dictation language is known.
    const prompt = getCleanupSystemPrompt("Jarvis", ["Medevio"], language, "de");

    const base = bundle.cleanupPrompt.replace(/\{\{agentName\}\}/g, "Jarvis");
    assert.ok(prompt.startsWith(base), `${language} base text`);
    assert.match(prompt, languageLine);
    assert.ok(prompt.endsWith(`${bundle.dictionarySuffix}Medevio`), `${language} dictionary line`);
  });
}

test("auto-detect keeps the UI language's cleanup prompt byte for byte", async (t) => {
  const { getCleanupSystemPrompt, useSettingsStore } = await load();
  const { getLanguageInstruction } = await import("../../src/utils/languageSupport.ts");
  withSettings(t, useSettingsStore, {
    customPrompts: { ...useSettingsStore.getState().customPrompts, cleanup: "" },
  });
  const prompt = getCleanupSystemPrompt("Jarvis", [], "auto", "en");
  assert.equal(
    prompt,
    `${EN.cleanupPrompt.replace(/\{\{agentName\}\}/g, "Jarvis")}\n\n${getLanguageInstruction("auto")}`
  );
});

test("a custom cleanup prompt is never replaced by a language set", async (t) => {
  const { getCleanupSystemPrompt, useSettingsStore } = await load();
  withSettings(t, useSettingsStore, {
    customPrompts: { ...useSettingsStore.getState().customPrompts, cleanup: "MY OWN RULES" },
  });
  assert.ok(getCleanupSystemPrompt(null, [], "cs", "en").startsWith("MY OWN RULES\n\n"));
});

test("translation keeps the UI language's prompt set", async (t) => {
  const { resolvePrompt, useSettingsStore } = await load();
  withSettings(t, useSettingsStore, {
    preferredLanguage: "cs",
    customPrompts: { ...useSettingsStore.getState().customPrompts, translate: "" },
  });
  const prompt = resolvePrompt("translate", {
    agentName: null,
    targetLanguageLabel: "German",
    uiLanguage: "en",
  });
  assert.equal(prompt, EN.translatePrompt.replace("{{targetLanguage}}", "German"));
});

for (const [language, heading, name, uiLanguage] of [
  ["cs", /^JAZYK VÝSTUPU: /, "čeština", "en"],
  ["sk", /^JAZYK VÝSTUPU: /, "slovenčina", "en"],
  ["en", /^OUTPUT LANGUAGE: /, "English", "de"],
]) {
  test(`a ${language} meeting summary prompt ends with the ${language} output-language instruction`, async () => {
    const { getSummaryLanguageInstruction } = await load();
    const { compileTemplatePrompt } = await import("../../src/helpers/templatePrompts.js");
    const { BUILTIN_ACTIONS, GENERATE_NOTES_KEY } =
      await import("../../src/helpers/builtinActions.js");
    const action = BUILTIN_ACTIONS.find((entry) => entry.translationKey === GENERATE_NOTES_KEY);

    const instruction = getSummaryLanguageInstruction({ language, uiLanguage });
    assert.match(instruction, heading);
    assert.ok(instruction.includes(name), `${language} names the expected language`);
    assert.ok(instruction.includes("(- [ ])"), "keeps the checkbox syntax");
    assert.doesNotMatch(instruction, /\{\{/);

    // What actionProcessingStore sends: the compiled template, then the line.
    const template = compileTemplatePrompt(
      { prompt: action.prompt, sections: action.sections, translation_key: action.translationKey },
      { isMeetingNote: true }
    );
    const systemPrompt = `${template}\n\n${instruction}`;
    assert.ok(systemPrompt.endsWith(instruction));
  });
}

test("under auto-detect the summary instruction names no language and defers to the transcript", async () => {
  const { getSummaryLanguageInstruction } = await load();
  const instruction = getSummaryLanguageInstruction({ language: "auto", uiLanguage: "cs" });
  // No spoken language: the UI language's wording is not used for a guess either.
  assert.match(
    instruction,
    /^OUTPUT LANGUAGE: Write the whole output in the language of the source material/
  );
  assert.doesNotMatch(instruction, /expected to be/);
  assert.equal(
    getSummaryLanguageInstruction({ language: "auto", detectedLanguage: "cs" }).slice(0, 14),
    "JAZYK VÝSTUPU:"
  );
});
