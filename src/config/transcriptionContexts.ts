import type { SettingsState } from "../stores/settingsStore";
import type { TranscriptionPolicyContext } from "../stores/policyRules";

export interface TranscriptionContextKeys {
  context: TranscriptionPolicyContext;
  mode: keyof SettingsState;
  useLocal: keyof SettingsState;
  cloudMode: keyof SettingsState;
  provider: keyof SettingsState;
  model: keyof SettingsState;
  baseUrl: keyof SettingsState;
}

/** The settings each transcription context (dictation, note recording, upload) routes on. */
export const TRANSCRIPTION_CONTEXT_KEYS: readonly TranscriptionContextKeys[] = [
  {
    context: "dictation",
    mode: "transcriptionMode",
    useLocal: "useLocalWhisper",
    cloudMode: "cloudTranscriptionMode",
    provider: "cloudTranscriptionProvider",
    model: "cloudTranscriptionModel",
    baseUrl: "cloudTranscriptionBaseUrl",
  },
  {
    context: "meeting",
    mode: "meetingTranscriptionMode",
    useLocal: "meetingUseLocalWhisper",
    cloudMode: "meetingCloudTranscriptionMode",
    provider: "meetingCloudTranscriptionProvider",
    model: "meetingCloudTranscriptionModel",
    baseUrl: "meetingCloudTranscriptionBaseUrl",
  },
  {
    context: "upload",
    mode: "uploadTranscriptionMode",
    useLocal: "uploadUseLocalWhisper",
    cloudMode: "uploadCloudTranscriptionMode",
    provider: "uploadCloudTranscriptionProvider",
    model: "uploadCloudTranscriptionModel",
    baseUrl: "uploadCloudTranscriptionBaseUrl",
  },
];
