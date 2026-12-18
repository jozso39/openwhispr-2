import { getBaseLanguageCode } from "./languageSupport";
import { detectTextLanguage } from "./textLanguage";

/**
 * The languages a dictation's own text may name for its cleanup prompt. Others
 * the text detector knows (German, French …) are not dictated here, so they get
 * the universal line like an undecided text.
 */
export const DICTATION_LANGUAGES: readonly string[] = Object.freeze(["cs", "sk", "en"]);

/**
 * Which language a dictation's cleanup works in, read from its transcript.
 * Returns a language code when the text settles it (`textLanguage.ts` needs
 * three evidence words, and two Czech-only or Slovak-only ones to split that
 * pair), so the cleanup gets that language's prompt set and output line, even
 * over a configured language: a Slovak or English dictation must not be
 * rewritten in Czech because the setting says Czech.
 *
 * Returns undefined when the text doesn't settle it, which keeps the setting:
 * under "auto" that is the English set (for the UI languages this fork uses)
 * with the universal line, which tells the model to keep the transcript's own
 * language and translate nothing. Short dictations mostly end there: the text
 * names Czech or Slovak for about one short dictation in twenty.
 */
export function decideDictationLanguage(
  text: string | null | undefined,
  allowed: readonly string[] = DICTATION_LANGUAGES
): string | undefined {
  const detected = getBaseLanguageCode(detectTextLanguage(text) ?? undefined);
  return detected && allowed.includes(detected) ? detected : undefined;
}
