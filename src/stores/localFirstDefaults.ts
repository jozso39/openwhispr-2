// OpenWhispr+ runs on this computer: a profile that has never loaded the settings
// store starts with every transcription and AI model scope on the local engines.
//
// The store's load-time migrations derive OpenWhispr Cloud modes from an empty
// profile and persist them, so its read fallbacks never apply to a new install.
// The store therefore asks isFreshProfile() before its first migration and calls
// applyLocalFirstDefaults() after the last one. A profile that already holds a
// routing key keeps what its own migrations derive.
import { INFERENCE_SCOPES, type InferenceScopeDefinition } from "../config/inferenceScopes";

type ProfileStorage = Pick<Storage, "getItem" | "setItem">;

const TRANSCRIPTION_DEFAULTS: Record<string, string> = {
  transcriptionMode: "local",
  useLocalWhisper: "true",
  meetingTranscriptionMode: "local",
  meetingUseLocalWhisper: "true",
  uploadTranscriptionMode: "local",
  uploadUseLocalWhisper: "true",
};

// A local scope with no model is switched off until one is on disk, as
// onboarding's local setup writes a row it leaves off (localSetupSettings.ts):
// no cloud provider or model sits behind the local mode. An optional scope is
// inactive until the user picks its model and has no mode of its own to set.
const LLM_DEFAULTS: Record<string, string> = Object.fromEntries(
  (Object.values(INFERENCE_SCOPES) as InferenceScopeDefinition[])
    .filter((scope) => !scope.optional)
    .flatMap(({ storeKeys }) => [
      [storeKeys.mode, "local"],
      [storeKeys.provider, ""],
      [storeKeys.model, ""],
    ])
);

export const LOCAL_FIRST_DEFAULTS: Readonly<Record<string, string>> = {
  ...TRANSCRIPTION_DEFAULTS,
  ...LLM_DEFAULTS,
};

// What a profile from before the migrations carries, plus the latch the first
// of them sets: any of these means the profile is not new.
const EXISTING_PROFILE_KEYS = [
  "_providerSettingsMigrated",
  "onboardingCompleted",
  "cloudTranscriptionMode",
  "cloudReasoningMode",
  "reasoningProvider",
  "reasoningModel",
  "cloudAgentMode",
  "agentProvider",
  "agentModel",
];

export function isFreshProfile(storage: ProfileStorage): boolean {
  return [...EXISTING_PROFILE_KEYS, ...Object.keys(LOCAL_FIRST_DEFAULTS)].every(
    (key) => storage.getItem(key) === null
  );
}

export function applyLocalFirstDefaults(storage: ProfileStorage): void {
  for (const [key, value] of Object.entries(LOCAL_FIRST_DEFAULTS)) {
    storage.setItem(key, value);
  }
}
