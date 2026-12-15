import { en as enPrompts, type PromptBundle } from "../../locales/prompts";

// When changing this text, move its old hash to the retired set in
// src/config/retiredPrompts.js and update the current-hash snapshot there.
const DEFAULT_CHAT_AGENT_PROMPT =
  "You are a helpful voice assistant. Respond concisely and conversationally. " +
  "Keep answers brief unless the user asks for detail. " +
  "You may be given a transcription of spoken input, so handle informal phrasing gracefully.";

// `followsSpokenLanguage`: the default comes from the prompt set of the
// language being dictated (see resolvePromptLanguage), not the UI language's.
// Translation keeps the UI language's set: its input is in the translation
// source language, which its callers don't pass.
export const PROMPT_KINDS = {
  cleanup: {
    i18nKey: "cleanupPrompt" as const,
    fallback: enPrompts.cleanupPrompt,
    followsSpokenLanguage: true,
  },
  dictationAgent: {
    i18nKey: "fullPrompt" as const,
    fallback: enPrompts.fullPrompt,
    followsSpokenLanguage: true,
  },
  translate: {
    i18nKey: "translatePrompt" as const,
    fallback: enPrompts.translatePrompt,
    followsSpokenLanguage: false,
  },
  chatAgent: {
    i18nKey: null,
    fallback: DEFAULT_CHAT_AGENT_PROMPT,
    followsSpokenLanguage: false,
  },
} as const satisfies Record<
  string,
  { i18nKey: keyof PromptBundle | null; fallback: string; followsSpokenLanguage: boolean }
>;

export type PromptKind = keyof typeof PROMPT_KINDS;
export const PROMPT_KIND_LIST = Object.keys(PROMPT_KINDS) as readonly PromptKind[];
