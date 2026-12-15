import { en as enPrompts, type PromptBundle } from "../../locales/prompts";

// `followsSpokenLanguage`: the default comes from the prompt set of the
// language being dictated (see resolvePromptLanguage), not the UI language's.
export const PROMPT_KINDS = {
  cleanup: {
    i18nKey: "cleanupPrompt" as const,
    fallback: enPrompts.cleanupPrompt,
    followsSpokenLanguage: true,
  },
} as const satisfies Record<
  string,
  { i18nKey: keyof PromptBundle | null; fallback: string; followsSpokenLanguage: boolean }
>;

export type PromptKind = keyof typeof PROMPT_KINDS;
export const PROMPT_KIND_LIST = Object.keys(PROMPT_KINDS) as readonly PromptKind[];
