import arPrompts from "./ar/prompts.json";
import csPrompts from "./cs/prompts.json";
import dePrompts from "./de/prompts.json";
import enPrompts from "./en/prompts.json";
import esPrompts from "./es/prompts.json";
import frPrompts from "./fr/prompts.json";
import itPrompts from "./it/prompts.json";
import jaPrompts from "./ja/prompts.json";
import ptPrompts from "./pt/prompts.json";
import ruPrompts from "./ru/prompts.json";
import skPrompts from "./sk/prompts.json";
import zhCNPrompts from "./zh-CN/prompts.json";
import zhTWPrompts from "./zh-TW/prompts.json";
import promptOnlyLocales from "./promptOnlyLocales.json";

export interface PromptBundle {
  cleanupPrompt: string;
  fullPrompt: string;
  dictionarySuffix: string;
  screenContextSuffix: string;
  translatePrompt: string;
}

export const en: PromptBundle = enPrompts;
export const ar: PromptBundle = arPrompts;
export const es: PromptBundle = esPrompts;
export const fr: PromptBundle = frPrompts;
export const de: PromptBundle = dePrompts;
export const pt: PromptBundle = ptPrompts;
export const it: PromptBundle = itPrompts;
export const ru: PromptBundle = ruPrompts;
export const ja: PromptBundle = jaPrompts;
export const zhCN: PromptBundle = zhCNPrompts;
export const zhTW: PromptBundle = zhTWPrompts;
// Czech and Slovak have a prompt set and no UI translation: a prompt set is
// picked by the language being spoken, which need not be a UI language.
export const cs: PromptBundle = csPrompts;
export const sk: PromptBundle = skPrompts;

export const PROMPTS_BY_LOCALE = {
  en,
  ar,
  es,
  fr,
  de,
  pt,
  it,
  ru,
  ja,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  cs,
  sk,
} as const;

export type PromptLocale = keyof typeof PROMPTS_BY_LOCALE;

/**
 * Sets i18n doesn't carry (it holds only the UI languages' prompts). The list
 * lives in promptOnlyLocales.json so scripts/check-i18n.js and the locale tests
 * read the same one: these folders hold prompts.json and no translation.json.
 */
export const PROMPT_ONLY_LOCALES: ReadonlySet<PromptLocale> = new Set(
  promptOnlyLocales as PromptLocale[]
);

const PROMPT_LOCALES = Object.keys(PROMPTS_BY_LOCALE) as PromptLocale[];

/**
 * The prompt set written in a language: its exact code first ("zh-CN"), then
 * its base code ("cs-CZ" → cs). "auto" and languages without a set have none.
 */
export function findPromptLocale(language: string | null | undefined): PromptLocale | undefined {
  const code = (language || "").trim().replace(/_/g, "-").toLowerCase();
  const match = (candidate: string) => PROMPT_LOCALES.find((l) => l.toLowerCase() === candidate);
  return match(code) ?? match(code.split("-")[0]);
}
