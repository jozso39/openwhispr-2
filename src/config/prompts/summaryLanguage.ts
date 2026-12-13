import { findPromptLocale, type PromptLocale } from "../../locales/prompts";
import { formatLanguageList } from "../../utils/languageSupport";
import { detectTextLanguage, type DetectedLanguage } from "../../utils/textLanguage";
import { resolvePromptLanguage } from "./index";

interface InstructionSet {
  instruction: string;
  /** The material's language, read from it. */
  known: string;
  /** The dictation language, when the material doesn't tell. */
  expected: string;
  /** The material is in a language without a prompt set: not English, but not named either. */
  other?: string;
  /** An example of the first heading translated. */
  heading: string;
}

// The note templates and actions are English in every locale, so a model left
// to itself answers a Czech meeting in English. This line closes every summary
// prompt and says which language to write in. Small local models write the
// language the line names and follow no "unless the material is in another
// language" clause, so the line names the language the material is in, names
// none when the material is in a language without a prompt set, and falls back
// to the dictation language only when the material has some sign of it. When
// the material doesn't tell at all, the line still names no language, but under
// a dictation language with its own set (Czech, Slovak) it is worded in that
// language, so a model that can't tell writes the user's language rather than
// English.
const SUMMARY_LANGUAGE_INSTRUCTIONS: Partial<Record<PromptLocale, InstructionSet>> & {
  en: InstructionSet;
} = {
  en: {
    instruction:
      'OUTPUT LANGUAGE: Write the whole output, headings included, in the language of the source material: the transcript, or the notes or the current summary when there is no transcript.{{language}} Never translate the content into English just because these instructions are in English. Translate every section heading these instructions name into that language, the first one too{{heading}}. Keep names, speaker labels, technical terms and any literal marker these instructions tell you to answer with exactly as they are. Write each checkbox item on its own line starting with "- [ ] ", with no other bullet before it and no backticks around it.',
    known: " The material is in {{language}}.",
    expected:
      " That language is expected to be {{language}}; if the material is clearly in another language, use that one.",
    other:
      ' The material is not in English, so no English heading may stay: translate "Summary" and every other heading into the language of the material.',
    heading: ' (for example "Summary")',
  },
  cs: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup včetně nadpisů piš v jazyce podkladů, tedy přepisu, a když přepis chybí, poznámek nebo stávajícího shrnutí.{{language}} Obsah nikdy nepřekládej do angličtiny jen proto, že jsou předchozí pokyny anglicky. Do tohoto jazyka přelož i všechny nadpisy sekcí, které pokyny uvádějí, včetně prvního{{heading}}. Jména, označení mluvčích, odborné výrazy a doslovné značky, kterými máš podle pokynů odpovědět, ponech přesně tak, jak jsou. Každou položku se zaškrtávacím políčkem piš na samostatný řádek, který začíná „- [ ] “, bez další odrážky před ním a bez zpětných apostrofů kolem.",
    known: " Podklady jsou v jazyce: {{language}}.",
    expected:
      " Očekávaný jazyk: {{language}}. Pokud jsou podklady zjevně v jiném jazyce, použij ten.",
    heading: " (například „Summary“ jako „Shrnutí“)",
  },
  sk: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup vrátane nadpisov píš v jazyku podkladov, teda prepisu, a keď prepis chýba, poznámok alebo existujúceho zhrnutia.{{language}} Obsah nikdy neprekladaj do angličtiny len preto, že sú predchádzajúce pokyny po anglicky. Do tohto jazyka prelož aj všetky nadpisy sekcií, ktoré pokyny uvádzajú, vrátane prvého{{heading}}. Mená, označenia hovoriacich, odborné výrazy a doslovné značky, ktorými máš podľa pokynov odpovedať, ponechaj presne tak, ako sú. Každú položku so zaškrtávacím políčkom píš na samostatný riadok, ktorý začína „- [ ] “, bez ďalšej odrážky pred ním a bez spätných apostrofov okolo.",
    known: " Podklady sú v jazyku: {{language}}.",
    expected: " Očakávaný jazyk: {{language}}. Ak sú podklady zjavne v inom jazyku, použi ten.",
    heading: " (napríklad „Summary“ ako „Zhrnutie“)",
  },
};

export interface SummaryLanguageInput {
  /** The text the summary is written from: the transcript, else the notes or the current summary. */
  material?: string | null;
  /**
   * The material's language when something already knows it (an audio language
   * detector, say): a language code, "other" for a language that has no prompt
   * set, or null for "not sure". Left out, it is read from `material`.
   */
  detected?: string | null;
  /** The dictation language setting; `undefined` reads it from the store. */
  language?: string | null;
  uiLanguage?: string | null;
}

export interface SummaryLanguage {
  /** The closing line of the summary prompt. */
  instruction: string;
  /** The prompt set the rest of the prompt (its dictionary line) is worded in. */
  promptLocale: PromptLocale;
}

/** A detected language as one of the three answers: a language with a prompt set, another one, or none. */
function asAnswer(detected: string | null): DetectedLanguage | string {
  if (!detected || detected === "other") return detected;
  return findPromptLocale(detected) ? detected : "other";
}

/**
 * Which language a note or meeting summary is written in, and the line that
 * says so. One answer drives the whole line, so the body and its headings
 * follow the same language:
 * - the material's language, when it is one with a prompt set;
 * - no language, when the material is clearly in another one (Polish, say):
 *   the line, in English, says to write in the material's language;
 * - the dictation language, only when the material has some evidence for it
 *   and none stronger for another, worded as an expectation;
 * - otherwise no language: the setting never names a language the material
 *   gives no sign of, but a Czech or Slovak setting words the line in its own
 *   language (an English setting, "auto" and the rest keep the English line).
 */
export function resolveSummaryLanguage(input: SummaryLanguageInput = {}): SummaryLanguage {
  const setting = resolvePromptLanguage({ language: input.language }).spokenLanguage;
  const fromText = input.detected === undefined;
  const confident = fromText ? detectTextLanguage(input.material) : input.detected;
  const found = asAnswer(
    confident ?? (fromText ? detectTextLanguage(input.material, setting) : null)
  );
  const settingSet = found === null ? findPromptLocale(setting) : undefined;
  const { spokenLanguage, promptLocale } =
    found === "other"
      ? { spokenLanguage: undefined, promptLocale: "en" as PromptLocale }
      : settingSet && settingSet !== "en" && settingSet in SUMMARY_LANGUAGE_INSTRUCTIONS
        ? { spokenLanguage: undefined, promptLocale: settingSet }
        : resolvePromptLanguage({ language: found, uiLanguage: input.uiLanguage });
  const wordedIn = promptLocale in SUMMARY_LANGUAGE_INSTRUCTIONS ? promptLocale : "en";
  const set = SUMMARY_LANGUAGE_INSTRUCTIONS[wordedIn] ?? SUMMARY_LANGUAGE_INSTRUCTIONS.en;
  const language = spokenLanguage ? formatLanguageList([spokenLanguage], wordedIn) : "";
  const named = language
    ? (confident ? set.known : set.expected).replace("{{language}}", language)
    : found === "other"
      ? (set.other ?? "")
      : "";
  const instruction = set.instruction
    .replace("{{language}}", named)
    .replace("{{heading}}", set.heading);
  return { instruction, promptLocale };
}
