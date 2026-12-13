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
  const { detectTextLanguage } = await import("../../src/utils/textLanguage.ts");
  return { ...prompts, useSettingsStore, detectTextLanguage };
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

const CZECH_MEETING =
  "Dobrý den, vítám vás na poradě k projektu nového e-shopu. Košík a platby kartou jsou hotové, zbývá dodělat registraci zákazníků. Petr říká, že napojení na sklad bude hotové do příští středy.";
const SLOVAK_MEETING =
  "Dobrý deň, vítam vás na porade k projektu nového e-shopu. Košík a platby kartou sú hotové, zostáva dokončiť registráciu zákazníkov. Peter hovorí, že napojenie na sklad bude hotové do budúcej stredy.";
const ENGLISH_MEETING =
  "Good morning, welcome to the planning meeting for the new online store. The cart and card payments are done, and the warehouse integration is still open. Peter says it will be finished by next Wednesday.";

for (const [label, material, setting, heading, line] of [
  [
    "Czech text, Czech setting",
    CZECH_MEETING,
    "cs",
    /^JAZYK VÝSTUPU: /,
    "Podklady jsou v jazyce: čeština.",
  ],
  [
    "Czech text, auto",
    CZECH_MEETING,
    "auto",
    /^JAZYK VÝSTUPU: /,
    "Podklady jsou v jazyce: čeština.",
  ],
  [
    "Czech text, English setting",
    CZECH_MEETING,
    "en",
    /^JAZYK VÝSTUPU: /,
    "Podklady jsou v jazyce: čeština.",
  ],
  [
    "Slovak text, auto",
    SLOVAK_MEETING,
    "auto",
    /^JAZYK VÝSTUPU: /,
    "Podklady sú v jazyku: slovenčina.",
  ],
  [
    "Slovak text, Czech setting",
    SLOVAK_MEETING,
    "cs",
    /^JAZYK VÝSTUPU: /,
    "Podklady sú v jazyku: slovenčina.",
  ],
  [
    "English text, Czech setting",
    ENGLISH_MEETING,
    "cs",
    /^OUTPUT LANGUAGE: /,
    "The material is in English.",
  ],
  [
    "English text, Slovak setting",
    ENGLISH_MEETING,
    "sk",
    /^OUTPUT LANGUAGE: /,
    "The material is in English.",
  ],
  [
    "English text, auto",
    ENGLISH_MEETING,
    "auto",
    /^OUTPUT LANGUAGE: /,
    "The material is in English.",
  ],
]) {
  // The store-level check (what the app sends) is in actionProcessingChunked.test.js.
  test(`the summary language line follows the material's text: ${label}`, async () => {
    const { resolveSummaryLanguage } = await load();
    const { instruction, promptLocale } = resolveSummaryLanguage({
      material,
      language: setting,
      uiLanguage: "de",
    });
    assert.match(instruction, heading);
    assert.ok(instruction.includes(line), `names the material's language: ${instruction}`);
    assert.equal(
      promptLocale,
      heading.source.includes("JAZYK") ? (line.includes("sú") ? "sk" : "cs") : "en"
    );
    assert.ok(instruction.includes("- [ ] "), "describes the checkbox line");
    assert.doesNotMatch(instruction, /\{\{|\n|expected to be|Očekávaný|Očakávaný/);
  });
}

// Short notes with a sign of the setting's language, too little for the text
// alone: the setting breaks the tie.
const SHORT_NOTES = {
  cs: "Koupit mléko a chleba na večeři, děkuji.",
  sk: "Zajtra ráno prídem neskôr, ďakujem.",
  en: "Invoice for Petr Novák tomorrow.",
};

for (const [setting, heading, expected] of [
  [
    "cs",
    /^JAZYK VÝSTUPU: /,
    "Očekávaný jazyk: čeština. Pokud jsou podklady zjevně v jiném jazyce, použij ten.",
  ],
  [
    "sk",
    /^JAZYK VÝSTUPU: /,
    "Očakávaný jazyk: slovenčina. Ak sú podklady zjavne v inom jazyku, použi ten.",
  ],
  ["en", /^OUTPUT LANGUAGE: /, "That language is expected to be English;"],
]) {
  test(`a short note with a sign of the ${setting} setting's language names it as expected`, async () => {
    const { resolveSummaryLanguage, detectTextLanguage } = await load();
    const material = SHORT_NOTES[setting];
    assert.equal(detectTextLanguage(material), null);
    const { instruction } = resolveSummaryLanguage({ material, language: setting });
    assert.match(instruction, heading);
    assert.ok(instruction.includes(expected), instruction);
  });
}

for (const [label, material, setting] of [
  ["a Czech note too short to show anything", "Koupit mléko", "cs"],
  ["a Czech note under the Slovak setting", "Koupit mléko a chleba na večeři, děkuji.", "sk"],
  ["a Slovak note under the Czech setting", "Zajtra ráno prídem neskôr, ďakujem.", "cs"],
  [
    "an English owners list of Tim, Jim, Jen, Tom",
    "Owners: Tim (API), Jim (UI), Jen (QA), Tom (docs).",
    "cs",
  ],
  [
    "Croatian about a team",
    "Tim je jutros imao kratki sastanak. Novi tim preuzima projekt u srijedu.",
    "cs",
  ],
  [
    "an English note naming Arab colleagues",
    "Talked to Khalid bin Salman, Omar al Farouk and Layla el Amin. Shipment leaves Sunday.",
    "sk",
  ],
  [
    "an English note naming German colleagues",
    "Call with Heike von Thun, Jürgen von der Heide and Lothar zu Dohna. Budget approved.",
    "cs",
  ],
  ["an English one-liner", "Meeting moved to 10:00.", "cs"],
  ["an English one-liner", "Meeting moved to 10:00.", "sk"],
]) {
  test(`the setting never names a language the text shows no sign of: ${label} (${setting})`, async () => {
    const { resolveSummaryLanguage, detectTextLanguage } = await load();
    const { instruction, promptLocale } = resolveSummaryLanguage({ material, language: setting });
    assert.doesNotMatch(instruction, /Očekávaný|Očakávaný|Podklady|čeština|slovenčina/);
    const found = detectTextLanguage(material, setting);
    if (found) {
      // The text names its own language (English here), in an English line.
      assert.ok(!["cs", "sk"].includes(found), found);
      assert.match(instruction, /^OUTPUT LANGUAGE: /);
      assert.equal(promptLocale, "en");
      return;
    }
    // With no answer from the text, the line names no language but is worded
    // in the setting's language.
    assert.doesNotMatch(instruction, /The material is|expected to be/);
    assert.match(instruction, /^JAZYK VÝSTUPU: /);
    assert.ok(instruction.includes(setting === "cs" ? "podkladů" : "podkladov"), instruction);
    assert.equal(promptLocale, setting);
  });
}

for (const setting of ["en", "auto", "de"]) {
  test(`with no answer from the text, the ${setting} setting keeps the English line`, async () => {
    const { resolveSummaryLanguage } = await load();
    const { instruction, promptLocale } = resolveSummaryLanguage({
      material: "Owners: Tim (API), Jim (UI), Jen (QA), Tom (docs).",
      language: setting,
    });
    assert.match(
      instruction,
      /^OUTPUT LANGUAGE: Write the whole output, headings included, in the language of the source material: [^.]*\. Never translate/
    );
    assert.equal(promptLocale, "en");
  });
}

test("neither the text nor the setting tells: the line names no language", async () => {
  const { resolveSummaryLanguage } = await load();
  const { instruction, promptLocale } = resolveSummaryLanguage({
    material: "Koupit mléko",
    language: "auto",
    uiLanguage: "cs",
  });
  // No spoken language: the UI language's wording is not used for a guess either.
  assert.match(
    instruction,
    /^OUTPUT LANGUAGE: Write the whole output, headings included, in the language of the source material/
  );
  assert.doesNotMatch(instruction, /expected to be|The material is in/);
  assert.equal(promptLocale, "en");
});

const ENGLISH_NOTE_WITH_CZECH_NAMES =
  "Kickoff with the Brno team\nPresent: Jiří Dvořák, Kateřina Šťastná, Ondřej Kůrka, Věra Šimůnková\n- Jiří: pricing for the third quarter\n- Kateřina: hiring plan, two people by June\n- Ondřej: office move, waiting for the lease";
const POLISH_MEETING =
  "Dzień dobry, zaczynamy spotkanie. Nie mamy jeszcze odpowiedzi od klienta, ale już wiemy, że budżet jest za mały. Kasia przygotuje nową ofertę do piątku, a ja zadzwonię do dostawcy.";

for (const setting of ["en", "auto", "cs", "sk"]) {
  test(`an English note naming Czech people is English under the ${setting} setting`, async () => {
    const { resolveSummaryLanguage } = await load();
    const { instruction, promptLocale } = resolveSummaryLanguage({
      material: ENGLISH_NOTE_WITH_CZECH_NAMES,
      language: setting,
    });
    assert.ok(instruction.includes("The material is in English."), instruction);
    assert.equal(promptLocale, "en");
  });
}

for (const setting of ["cs", "sk", "en", "auto"]) {
  test(`Polish material names no language under the ${setting} setting`, async () => {
    const { resolveSummaryLanguage } = await load();
    const { instruction, promptLocale } = resolveSummaryLanguage({
      material: POLISH_MEETING,
      language: setting,
    });
    assert.match(instruction, /^OUTPUT LANGUAGE: .*in the language of the source material/);
    assert.doesNotMatch(instruction, /The material is in|expected to be|čeština|slovenčina/);
    assert.equal(promptLocale, "en");
  });
}

test("a language known from elsewhere replaces reading the text", async () => {
  const { resolveSummaryLanguage } = await load();
  // An audio detector's answer wins over the text, whatever the text says.
  const fromAudio = resolveSummaryLanguage({
    material: ENGLISH_MEETING,
    detected: "sk",
    language: "en",
  });
  assert.ok(fromAudio.instruction.includes("Podklady sú v jazyku: slovenčina."));
  assert.equal(fromAudio.promptLocale, "sk");
  // A language without a prompt set is "other": no language is named.
  const polish = resolveSummaryLanguage({
    material: CZECH_MEETING,
    detected: "pl",
    language: "cs",
  });
  assert.doesNotMatch(polish.instruction, /The material is in|Podklady|Očekávaný/);
  // null means "not sure": no language is named, whatever the setting; a
  // Czech setting words the line in Czech.
  const unsure = resolveSummaryLanguage({
    material: ENGLISH_MEETING,
    detected: null,
    language: "cs",
  });
  assert.match(unsure.instruction, /^JAZYK VÝSTUPU: /);
  assert.doesNotMatch(unsure.instruction, /Očekávaný|Podklady jsou|čeština|The material is in/);
  const unsureEn = resolveSummaryLanguage({
    material: ENGLISH_MEETING,
    detected: null,
    language: "en",
  });
  assert.match(unsureEn.instruction, /^OUTPUT LANGUAGE: /);
  assert.doesNotMatch(unsureEn.instruction, /The material is in|expected to be/);
});

test("the translated example heading is given whether the text or the setting names the language", async () => {
  const { resolveSummaryLanguage } = await load();
  // Without the example, the local model kept the English headings over short
  // Czech and Slovak notes the text alone could not place.
  const known = resolveSummaryLanguage({ material: CZECH_MEETING, language: "sk" }).instruction;
  assert.ok(known.includes("„Summary“ jako „Shrnutí“"), known);
  const expected = resolveSummaryLanguage({ material: SHORT_NOTES.cs, language: "cs" }).instruction;
  assert.ok(expected.includes("Očekávaný jazyk: čeština."), expected);
  assert.ok(expected.includes("„Summary“ jako „Shrnutí“"), expected);
  const expectedSk = resolveSummaryLanguage({
    material: SHORT_NOTES.sk,
    language: "sk",
  }).instruction;
  assert.ok(expectedSk.includes("Očakávaný jazyk: slovenčina."), expectedSk);
  assert.ok(expectedSk.includes("„Summary“ ako „Zhrnutie“"), expectedSk);
});

test("material in another language is told that no English heading may stay", async () => {
  const { resolveSummaryLanguage } = await load();
  const { instruction } = resolveSummaryLanguage({ material: POLISH_MEETING, language: "cs" });
  assert.ok(
    instruction.includes("The material is not in English, so no English heading may stay"),
    instruction
  );
  const english = resolveSummaryLanguage({ material: ENGLISH_MEETING, language: "cs" }).instruction;
  assert.doesNotMatch(english, /not in English/);
});

test("the screen-context suffix stays on the UI language's set", async (t) => {
  const { appendScreenContextSuffix, useSettingsStore } = await load();
  withSettings(t, useSettingsStore, { preferredLanguage: "cs" });
  assert.equal(appendScreenContextSuffix("BASE", "en"), `BASE${EN.screenContextSuffix}`);
});
