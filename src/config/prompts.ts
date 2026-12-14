import { resolvePrompt, appendLanguageAndDictionary } from "./prompts/index";
import { appendToneStyleSuffix } from "./prompts/toneStyle";
import type { DictationToneStyle } from "./toneStyle";
import type { ChineseScriptTarget } from "../utils/chineseScript";
import { useSettingsStore } from "../stores/settingsStore";

export {
  resolvePrompt,
  getDefaultPromptText,
  appendDictionarySuffix,
  appendScreenContextSuffix,
  appendPlainTextResponseSuffix,
  wrapCleanupTranscript,
} from "./prompts/index";
export { resolvePromptLanguage, type PromptLanguageInput } from "./prompts/index";
export {
  resolveSummaryLanguage,
  type SummaryLanguage,
  type SummaryLanguageInput,
} from "./prompts/summaryLanguage";
export { PROMPT_KINDS, PROMPT_KIND_LIST, type PromptKind } from "./prompts/registry";
export function getCleanupSystemPrompt(
  agentName: string | null,
  customDictionary?: string[],
  language?: string,
  uiLanguage?: string,
  toneStyle?: DictationToneStyle | null,
  cleanupScript?: ChineseScriptTarget,
  promptTemplate?: string
): string {
  const prompt = resolvePrompt("cleanup", {
    agentName,
    language,
    cleanupScript,
    customDictionary,
    uiLanguage,
    promptTemplate,
  });
  // A custom cleanup prompt is the user's own instruction, which the tone's
  // priority sentence would override; Cloud cleanup skips the tone the same way.
  if (promptTemplate ?? useSettingsStore.getState().customPrompts.cleanup) return prompt;
  return appendToneStyleSuffix(prompt, toneStyle);
}

export interface CleanupSuffixOptions {
  customDictionary?: string[];
  language?: string;
  uiLanguage?: string;
  toneStyle?: DictationToneStyle | null;
  cleanupScript?: ChineseScriptTarget;
}

/**
 * A cleanup model's own base line followed by exactly the lines the default
 * cleanup prompt gets after its base text: language, Custom Dictionary, shared
 * team dictionary, then Tone & Style.
 */
export function appendCleanupSuffixes(base: string, opts: CleanupSuffixOptions): string {
  return appendToneStyleSuffix(appendLanguageAndDictionary(base, opts), opts.toneStyle);
}

export function getWordBoost(customDictionary?: string[]): string[] {
  if (!customDictionary || customDictionary.length === 0) return [];
  return customDictionary.filter((w) => w.trim());
}
