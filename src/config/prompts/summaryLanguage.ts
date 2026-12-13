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
  /** How the first heading is translated, when the material's language is known. */
  knownHeading: string;
  /** The same, worded without a translation that could pull the model off the material's language. */
  expectedHeading: string;
}

// The note templates and actions are English in every locale, so a model left
// to itself answers a Czech meeting in English. This line closes every summary
// prompt and says which language to write in. Small local models write the
// language the line names and follow no "unless the material is in another
// language" clause, so the line names the language the material is in, names
// none when the material is in a language without a prompt set, and falls back
// to the dictation language only when the material doesn't tell.
const SUMMARY_LANGUAGE_INSTRUCTIONS: Partial<Record<PromptLocale, InstructionSet>> & {
  en: InstructionSet;
} = {
  en: {
    instruction:
      'OUTPUT LANGUAGE: Write the whole output, headings included, in the language of the source material: the transcript, or the notes or the current summary when there is no transcript.{{language}} Never translate the content into English just because these instructions are in English. Translate every section heading these instructions name into that language, the first one too{{heading}}. Keep names, speaker labels, technical terms and any literal marker these instructions tell you to answer with exactly as they are. Write each checkbox item on its own line starting with "- [ ] ", with no other bullet before it and no backticks around it.',
    known: " The material is in {{language}}.",
    expected:
      " That language is expected to be {{language}}; if the material is clearly in another language, use that one.",
    knownHeading: ' (for example "Summary")',
    expectedHeading: ' (for example "Summary")',
  },
  cs: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup včetně nadpisů piš v jazyce podkladů, tedy přepisu, a když přepis chybí, poznámek nebo stávajícího shrnutí.{{language}} Obsah nikdy nepřekládej do angličtiny jen proto, že jsou předchozí pokyny anglicky. Do tohoto jazyka přelož i všechny nadpisy sekcí, které pokyny uvádějí, včetně prvního{{heading}}. Jména, označení mluvčích, odborné výrazy a doslovné značky, kterými máš podle pokynů odpovědět, ponech přesně tak, jak jsou. Každou položku se zaškrtávacím políčkem piš na samostatný řádek, který začíná „- [ ] “, bez další odrážky před ním a bez zpětných apostrofů kolem.",
    known: " Podklady jsou v jazyce: {{language}}.",
    expected:
      " Očekávaný jazyk: {{language}}. Pokud jsou podklady zjevně v jiném jazyce, použij ten.",
    knownHeading: " (například „Summary“ jako „Shrnutí“)",
    expectedHeading: " (například „Summary“)",
  },
  sk: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup vrátane nadpisov píš v jazyku podkladov, teda prepisu, a keď prepis chýba, poznámok alebo existujúceho zhrnutia.{{language}} Obsah nikdy neprekladaj do angličtiny len preto, že sú predchádzajúce pokyny po anglicky. Do tohto jazyka prelož aj všetky nadpisy sekcií, ktoré pokyny uvádzajú, vrátane prvého{{heading}}. Mená, označenia hovoriacich, odborné výrazy a doslovné značky, ktorými máš podľa pokynov odpovedať, ponechaj presne tak, ako sú. Každú položku so zaškrtávacím políčkom píš na samostatný riadok, ktorý začína „- [ ] “, bez ďalšej odrážky pred ním a bez spätných apostrofov okolo.",
    known: " Podklady sú v jazyku: {{language}}.",
    expected: " Očakávaný jazyk: {{language}}. Ak sú podklady zjavne v inom jazyku, použi ten.",
    knownHeading: " (napríklad „Summary“ ako „Zhrnutie“)",
    expectedHeading: " (napríklad „Summary“)",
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
function materialLanguage(input: SummaryLanguageInput): DetectedLanguage | string {
  const detected =
    input.detected === undefined ? detectTextLanguage(input.material) : input.detected;
  if (!detected || detected === "other") return detected ?? null;
  return findPromptLocale(detected) ? detected : "other";
}

/**
 * Which language a note or meeting summary is written in, and the line that
 * says so. One answer drives the whole line, so the body and its headings
 * follow the same language:
 * - the material's language, when it is one with a prompt set;
 * - no language, when the material is clearly in another one (Polish, say):
 *   the line, in English, says to write in the material's language;
 * - the dictation language, when the material doesn't tell, worded as an
 *   expectation the material may overrule; none when that is "auto" too.
 */
export function resolveSummaryLanguage(input: SummaryLanguageInput = {}): SummaryLanguage {
  const found = materialLanguage(input);
  const { spokenLanguage, promptLocale } =
    found === "other"
      ? { spokenLanguage: undefined, promptLocale: "en" as PromptLocale }
      : resolvePromptLanguage(
          found
            ? { language: found, uiLanguage: input.uiLanguage }
            : { language: input.language, uiLanguage: input.uiLanguage }
        );
  const wordedIn = promptLocale in SUMMARY_LANGUAGE_INSTRUCTIONS ? promptLocale : "en";
  const set = SUMMARY_LANGUAGE_INSTRUCTIONS[wordedIn] ?? SUMMARY_LANGUAGE_INSTRUCTIONS.en;
  const known = Boolean(found);
  const language = spokenLanguage ? formatLanguageList([spokenLanguage], wordedIn) : "";
  const named = language
    ? (known ? set.known : set.expected).replace("{{language}}", language)
    : "";
  const instruction = set.instruction
    .replace("{{language}}", named)
    .replace("{{heading}}", known && language ? set.knownHeading : set.expectedHeading);
  return { instruction, promptLocale };
}
