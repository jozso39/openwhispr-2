const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");

// The dictation cleanup works in the language its transcript is written in
// (src/utils/dictationLanguage.ts). When the text doesn't settle it, the
// setting stays, and under "auto" the English set carries the universal line:
// keep the transcript's language, translate nothing, never swap Czech and Slovak.

const LOCALES = path.join(__dirname, "..", "..", "src", "locales");
const bundle = (locale) =>
  JSON.parse(fs.readFileSync(path.join(LOCALES, locale, "prompts.json"), "utf8"));
const base = (locale) => bundle(locale).cleanupPrompt.replace(/\{\{agentName\}\}/g, "Jarvis");

const CZECH =
  "Ahoj Petře, posílám ti ty podklady, které jsme včera probírali. Můžeš se na ně podívat ještě dnes? Potřebujeme to mít hotové do pátku, protože pak už nebude čas.";
const SLOVAK =
  "Ahoj Peter, posielam ti tie podklady, ktoré sme včera preberali. Môžeš sa na ne pozrieť ešte dnes? Potrebujeme to mať hotové do piatku, pretože potom už nebude čas.";
const ENGLISH =
  "Hi Peter, I am sending you the documents we talked about yesterday. Can you take a look at them today? We need to have it done by Friday.";
// Too short for the text to tell Czech from Slovak, or from anything.
const SHORT_CZECH = "Ahoj, jak se máš?";
const SHORT_SLOVAK = "Ďakujem, uvidíme sa zajtra.";

const UNIVERSAL = /never turn Slovak into Czech or Czech into Slovak/;
const CZECH_LINE = /The user's preferred language is Czech/;
const SLOVAK_LINE = /The user's preferred language is Slovak/;

test("the dictation's own text picks its cleanup language", async (t) => {
  const { window } = installBrowserGlobals(t, { window: { dispatchEvent() {} } });
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-dictation-language-",
    mockModules: {
      "/utils/logger":
        "export default { debug() {}, info() {}, warn() {}, error() {}, logReasoning() {} };",
    },
  });
  const AudioManager = (await vite.ssrLoadModule("/helpers/audioManager.js")).default;
  const service = (await vite.ssrLoadModule("/services/ReasoningService.ts")).default;
  t.after(() => service.destroy());
  const { useSettingsStore } = await vite.ssrLoadModule("/stores/settingsStore.ts");
  const { usePolicyStore } = await vite.ssrLoadModule("/stores/policyStore.ts");
  usePolicyStore.setState({ status: "unmanaged", policy: null });
  useSettingsStore.setState({
    useCleanupModel: true,
    cleanupMode: "local",
    cleanupProvider: "local",
    cleanupModel: "test-model",
    useDictationAgent: false,
    customPrompts: { cleanup: "" },
    customDictionary: [],
    uiLanguage: "en",
    agentName: "Jarvis",
  });
  window.localStorage.setItem("agentName", "Jarvis");

  const cleanupPrompt = async (text, { language, translation = false } = {}) => {
    useSettingsStore.setState({ preferredLanguage: language });
    const manager = Object.assign(Object.create(AudioManager.prototype), {
      voiceAgentRequested: false,
      translationRequested: translation,
      pendingCleanupFailure: null,
      getWhisperPrompt: () => null,
      isDictionaryEcho: () => false,
      isReasoningAvailable: async () => true,
    });
    let prompt = null;
    window.electronAPI.processLocalReasoning = async (input, _model, _name, config) => {
      prompt = config.systemPrompt;
      return { success: true, text };
    };
    await manager.processTranscription(text, "local-parakeet");
    assert.ok(prompt, "cleanup ran");
    return prompt;
  };

  await t.test("Czech and Slovak text get their own sets under auto", async () => {
    const czech = await cleanupPrompt(CZECH, { language: "auto" });
    assert.ok(czech.startsWith(base("cs")), "Czech set");
    assert.match(czech, CZECH_LINE);
    const slovak = await cleanupPrompt(SLOVAK, { language: "auto" });
    assert.ok(slovak.startsWith(base("sk")), "Slovak set");
    assert.match(slovak, SLOVAK_LINE);
    const english = await cleanupPrompt(ENGLISH, { language: "auto" });
    assert.ok(english.startsWith(base("en")), "English set");
    assert.doesNotMatch(english, UNIVERSAL);
  });

  await t.test("short Czech or Slovak gets the English set with the universal line", async () => {
    for (const text of [SHORT_CZECH, SHORT_SLOVAK]) {
      const prompt = await cleanupPrompt(text, { language: "auto" });
      assert.ok(prompt.startsWith(base("en")), `English set for ${text}`);
      assert.match(prompt, UNIVERSAL, text);
      assert.match(prompt, /Never translate/, text);
      assert.doesNotMatch(prompt, /You MUST write your entire output in/, text);
    }
  });

  await t.test("clear text overrides a configured language; unclear text keeps it", async () => {
    const slovak = await cleanupPrompt(SLOVAK, { language: "cs" });
    assert.ok(slovak.startsWith(base("sk")), "Slovak text is not cleaned as Czech");
    assert.match(slovak, SLOVAK_LINE);
    const english = await cleanupPrompt(ENGLISH, { language: "cs" });
    assert.doesNotMatch(english, CZECH_LINE, "English text is not cleaned as Czech");
    const short = await cleanupPrompt(SHORT_SLOVAK, { language: "sk" });
    assert.ok(short.startsWith(base("sk")), "the setting stays when the text can't tell");
  });

  await t.test("translation keeps the configured source language", async () => {
    useSettingsStore.setState({
      translationSourceLanguage: "cs",
      translationTargetLanguage: "en",
      useDictationTranslation: true,
    });
    t.after(() => useSettingsStore.setState({ useDictationTranslation: false }));
    let translated = null;
    window.electronAPI.processLocalReasoning = async (_input, _model, _name, config) => {
      translated = config.systemPrompt;
      return { success: true, text: ENGLISH };
    };
    const manager = Object.assign(Object.create(AudioManager.prototype), {
      voiceAgentRequested: false,
      translationRequested: true,
      pendingCleanupFailure: null,
      getWhisperPrompt: () => null,
      isDictionaryEcho: () => false,
      isReasoningAvailable: async () => true,
    });
    useSettingsStore.setState({ preferredLanguage: "auto" });
    await manager.processTranscription(SLOVAK, "local-parakeet");
    assert.ok(translated, "the translation chain ran");
    assert.doesNotMatch(translated, SLOVAK_LINE);
  });
});
