/**
 * What a settings file means for this computer: where audio and text would go, which
 * models would be missing and what a shorter retention would delete. Pure, for the
 * confirmation shown before an import.
 */
import { INFERENCE_SCOPES, type InferenceScope } from "../config/inferenceScopes";
import { settingsOfKind, type ExportableSetting } from "../config/exportableSettings";
import { address, readableAddress } from "../config/settingKinds";
import { TRANSCRIPTION_CONTEXT_KEYS } from "../config/transcriptionContexts";
import type { TranscriptionPolicyContext } from "../stores/policyRules";
import {
  hasOwnCleanupModel,
  hasOwnTranscriptionModel,
  localSpeechModelOf,
  type LanguageProfile,
  type LanguageProfileTranscription,
} from "./languageProfiles";
import type { SettingsFile } from "./settingsTransfer";

/** What an address or a model is used for. */
export type SettingUse =
  | { speech: TranscriptionPolicyContext }
  | { llm: InferenceScope }
  | { mode: LanguageProfile }
  | { provider: "azure" };

type Read = (key: string) => string;

const reader =
  (file: SettingsFile): Read =>
  (key) =>
    file.settings[key as ExportableSetting] ?? "";

const speechKey = (context: TranscriptionPolicyContext, key: string): string =>
  context === "dictation" ? key : `${context}${key[0].toUpperCase()}${key.slice(1)}`;

const SCOPES = Object.keys(INFERENCE_SCOPES) as InferenceScope[];

/** Scopes with a switch of their own, and what it says until it is touched. */
const SCOPE_SWITCHES: Partial<Record<InferenceScope, [ExportableSetting, boolean]>> = {
  dictationCleanup: ["useCleanupModel", true],
  dictationAgent: ["useDictationAgent", true],
  dictationAgentVision: ["useDictationAgentVisionModel", false],
  dictationTranslation: ["useDictationTranslation", false],
};

const isOn = (read: Read, scope: InferenceScope): boolean => {
  const [key, byDefault] = SCOPE_SWITCHES[scope] ?? [];
  return !key || (read(key) || String(byDefault)) === "true";
};

// The model for screenshots has no mode of its own: it is always an online one.
const modeOf = (read: Read, scope: InferenceScope): string =>
  scope === "dictationAgentVision" ? "providers" : read(INFERENCE_SCOPES[scope].storeKeys.mode);

function useOfAddress(key: ExportableSetting): SettingUse {
  const speech = TRANSCRIPTION_CONTEXT_KEYS.find(
    ({ context, baseUrl }) =>
      key === baseUrl || key === speechKey(context, "remoteTranscriptionUrl")
  );
  if (speech) return { speech: speech.context };
  const llm = SCOPES.find((scope) => {
    const keys: { cloudBaseUrl?: string; remoteUrl?: string } = INFERENCE_SCOPES[scope].storeKeys;
    return key === keys.cloudBaseUrl || key === keys.remoteUrl;
  });
  return llm ? { llm } : { provider: "azure" };
}

const ADDRESS_USES = settingsOfKind(address).map((key) => ({ key, use: useOfAddress(key) }));

/** Every server address in the file with what it is for, one entry per address. */
export function importedAddresses(file: SettingsFile): { address: string; uses: SettingUse[] }[] {
  const read = reader(file);
  const found = [
    ...ADDRESS_USES.map(({ key, use }) => ({ value: read(key), use })),
    ...file.profiles.flatMap((mode) => [
      { value: mode.transcription?.cloudTranscriptionBaseUrl, use: { mode } },
      { value: mode.cleanup?.cleanupCloudBaseUrl, use: { mode } },
    ]),
  ];
  const byAddress = new Map<string, SettingUse[]>();
  for (const { value, use } of found) {
    if (!value) continue;
    const shown = readableAddress(value);
    byAddress.set(shown, [...(byAddress.get(shown) ?? []), use]);
  }
  return [...byAddress].map(([shown, uses]) => ({ address: shown, uses }));
}

/** The online services the file's choices send audio or text to, by provider id. */
export function importedCloudProviders(file: SettingsFile): string[] {
  const read = reader(file);
  const speechProvider = read("cloudTranscriptionProvider") || "openai";
  const providers = [
    ...TRANSCRIPTION_CONTEXT_KEYS.filter(({ mode }) => read(mode) === "providers").map(
      ({ provider }) => read(provider) || speechProvider
    ),
    ...SCOPES.filter(
      (scope) => isOn(read, scope) && ["providers", "enterprise"].includes(modeOf(read, scope))
    ).map((scope) => read(INFERENCE_SCOPES[scope].storeKeys.provider)),
    ...file.profiles.flatMap((mode) => [
      hasOwnTranscriptionModel(mode) &&
        mode.transcription.transcriptionMode === "providers" &&
        mode.transcription.cloudTranscriptionProvider,
      hasOwnCleanupModel(mode) &&
        mode.cleanup.cleanupMode === "providers" &&
        mode.cleanup.cleanupProvider,
    ]),
  ];
  // A custom one is an address, listed with the others.
  return [...new Set(providers)].filter(
    (provider): provider is string => !!provider && provider !== "custom"
  );
}

/** The local models the file's choices run on, by id. */
export function importedLocalModels(file: SettingsFile): string[] {
  const read = reader(file);
  // Note recording and uploads follow the dictation in what they leave unset.
  const speechModel = (context: TranscriptionPolicyContext) => {
    const own = (key: string) => read(speechKey(context, key)) || read(key);
    return localSpeechModelOf({
      localTranscriptionProvider: own(
        "localTranscriptionProvider"
      ) as LanguageProfileTranscription["localTranscriptionProvider"],
      whisperModel: own("whisperModel"),
      parakeetModel: own("parakeetModel"),
      cohereModel: own("cohereModel"),
    });
  };
  const models = [
    ...TRANSCRIPTION_CONTEXT_KEYS.filter(({ mode }) => read(mode) === "local").map(({ context }) =>
      speechModel(context)
    ),
    read("allowLocalFallback") === "true" && read("fallbackWhisperModel"),
    ...SCOPES.filter((scope) => isOn(read, scope) && modeOf(read, scope) === "local").map((scope) =>
      read(INFERENCE_SCOPES[scope].storeKeys.model)
    ),
    ...file.profiles.flatMap(({ transcription, cleanup }) => [
      transcription?.transcriptionMode === "local" && localSpeechModelOf(transcription),
      cleanup?.cleanupMode === "local" && cleanup.cleanupModel,
    ]),
  ];
  return [...new Set(models)].filter((model): model is string => !!model);
}

const DEFAULT_AUDIO_RETENTION_DAYS = 30;

/** Whether the file keeps recordings or transcripts for less time than this computer does. */
export function shortensRetention(
  file: SettingsFile,
  current: { audioRetentionDays: number; transcriptRetentionDays: number }
): boolean {
  const { audioRetentionDays: audio, transcriptRetentionDays: transcripts } = file.settings;
  // For transcripts 0 means for good.
  const forGood = (days: number) => days || Infinity;
  return (
    (audio !== undefined &&
      Number(audio ?? DEFAULT_AUDIO_RETENTION_DAYS) < current.audioRetentionDays) ||
    (transcripts !== undefined &&
      forGood(Number(transcripts)) < forGood(current.transcriptRetentionDays))
  );
}
