import type { PromptLocale } from "../../locales/prompts";
import { formatLanguageList } from "../../utils/languageSupport";
import { resolvePromptLanguage, type PromptLanguageInput } from "./index";

// The note templates and actions are English in every locale, so a model left
// to itself answers a Czech meeting in English. This line closes every summary
// prompt and says which language to write in. `expected` is added only when the
// spoken language is known; under auto-detect the transcript alone decides.
const SUMMARY_LANGUAGE_INSTRUCTIONS: Partial<
  Record<PromptLocale, { instruction: string; expected: string }>
> & { en: { instruction: string; expected: string } } = {
  en: {
    instruction:
      "OUTPUT LANGUAGE: Write the whole output in the language of the source material: the transcript, or the notes or the current summary when there is no transcript.{{expected}} Never translate the content into English just because these instructions are in English. Write the section headings these instructions name in the output language too. Keep names, speaker labels, technical terms, the checkbox syntax (- [ ]) and any literal marker these instructions tell you to answer with exactly as they are.",
    expected:
      " That language is expected to be {{language}}; if the material is clearly in another language, use that one.",
  },
  cs: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup piš v jazyce podkladů, tedy přepisu, a když přepis chybí, poznámek nebo stávajícího shrnutí.{{expected}} Obsah nikdy nepřekládej do angličtiny jen proto, že jsou předchozí pokyny anglicky. V jazyce výstupu piš i nadpisy sekcí, které pokyny uvádějí. Jména, označení mluvčích, odborné výrazy, zápis zaškrtávacích políček (- [ ]) a doslovné značky, kterými máš podle pokynů odpovědět, ponech přesně tak, jak jsou.",
    expected:
      " Očekávaný jazyk: {{language}}. Pokud jsou podklady zjevně v jiném jazyce, použij ten.",
  },
  sk: {
    instruction:
      "JAZYK VÝSTUPU: Celý výstup píš v jazyku podkladov, teda prepisu, a keď prepis chýba, poznámok alebo existujúceho zhrnutia.{{expected}} Obsah nikdy neprekladaj do angličtiny len preto, že sú predchádzajúce pokyny po anglicky. V jazyku výstupu píš aj nadpisy sekcií, ktoré pokyny uvádzajú. Mená, označenia hovoriacich, odborné výrazy, zápis zaškrtávacích políčok (- [ ]) a doslovné značky, ktorými máš podľa pokynov odpovedať, ponechaj presne tak, ako sú.",
    expected: " Očakávaný jazyk: {{language}}. Ak sú podklady zjavne v inom jazyku, použi ten.",
  },
};

/**
 * The closing line of a note or meeting summary prompt: write in the language
 * of the transcript. Worded in the spoken language's prompt set where one has
 * it, in English otherwise, and it names the spoken language when it is known.
 */
export function getSummaryLanguageInstruction(input: PromptLanguageInput = {}): string {
  const { spokenLanguage, promptLocale } = resolvePromptLanguage(input);
  const wordedIn = promptLocale in SUMMARY_LANGUAGE_INSTRUCTIONS ? promptLocale : "en";
  const { instruction, expected } =
    SUMMARY_LANGUAGE_INSTRUCTIONS[wordedIn] ?? SUMMARY_LANGUAGE_INSTRUCTIONS.en;
  const language = spokenLanguage ? formatLanguageList([spokenLanguage], wordedIn) : "";
  return instruction.replace(
    "{{expected}}",
    language ? expected.replace("{{language}}", language) : ""
  );
}
