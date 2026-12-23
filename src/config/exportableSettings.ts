import { EMAIL_DRAFT_TARGET_SETTINGS } from "../utils/emailDraftTarget";
import { KEEP_AUDIO_FOREVER_DAYS } from "../utils/audioRetention.js";
import { SARVAM_MODES } from "../utils/sarvam.js";
import { SUPPORTED_UI_LANGUAGES } from "../i18n";
import whisperVad from "../constants/whisperVad.json";
import {
  address,
  appList,
  flag,
  hotkeys,
  language,
  languageList,
  line,
  numberBetween,
  oneOf,
  profileName,
  text,
  toneStyles,
  urlPart,
} from "./settingKinds";

const speechMode = oneOf(["local", "providers", "self-hosted"]);
const llmMode = oneOf(["local", "providers", "self-hosted", "enterprise"]);
const speechEngine = oneOf(["whisper", "nvidia", "cohere"]);
const serverType = oneOf(["lan", "openai-compatible"]);
const ownKeyRouting = oneOf(["byok", ""]);
const sarvamMode = oneOf(SARVAM_MODES);
const retentionDays = numberBetween(0, KEEP_AUDIO_FOREVER_DAYS);
const vad = (key: keyof typeof whisperVad.LIMITS) =>
  numberBetween(whisperVad.LIMITS[key].min, whisperVad.LIMITS[key].max);

/**
 * Every setting an export file holds, by its localStorage key. A setting that isn't
 * listed here stays on this computer, so one added later has to be let out on purpose.
 *
 * Left out on purpose: API keys and other secrets, sign-in state, the chosen microphone
 * and its input channel, the notes folder with the switch that depends on it, launch at
 * login, GPU choices, the debug log, what has been dismissed or migrated, and caches such
 * as the last model used per provider. Modes have a section of their own in the file.
 */
export const EXPORTABLE_SETTINGS = {
  // Dictation
  preferredLanguage: language,
  spokenLanguages: languageList,
  chineseScriptPreference: oneOf(["as-transcribed", "simplified", "traditional"]),
  autoPasteEnabled: flag,
  keepTranscriptionInClipboard: flag,
  showCardWithoutTextField: flag,
  autoLearnCorrections: flag,
  audioCuesEnabled: flag,
  pauseMediaOnDictation: flag,
  micWarmHoldSeconds: oneOf([0, 10, 60, 900]),
  microphoneSelectionMode: oneOf(["built-in", "system"]),
  preferBuiltInMic: flag,

  // Hotkeys
  dictationKey: hotkeys,
  meetingKey: hotkeys,
  voiceAgentKey: hotkeys,
  translationKey: hotkeys,
  languageProfileCycleKey: hotkeys,
  activationMode: oneOf(["tap", "push"]),
  meetingHotkeyLayoutMode: oneOf(["side-panel", "full-width"]),

  // Speech models
  transcriptionMode: speechMode,
  useLocalWhisper: flag,
  localTranscriptionProvider: speechEngine,
  whisperModel: line,
  parakeetModel: line,
  cohereModel: line,
  cloudTranscriptionMode: ownKeyRouting,
  cloudTranscriptionProvider: line,
  cloudTranscriptionModel: line,
  cloudTranscriptionBaseUrl: address,
  remoteTranscriptionType: serverType,
  remoteTranscriptionUrl: address,
  remoteTranscriptionModel: line,
  meetingTranscriptionMode: speechMode,
  meetingUseLocalWhisper: flag,
  meetingLocalTranscriptionProvider: speechEngine,
  meetingWhisperModel: line,
  meetingParakeetModel: line,
  meetingCohereModel: line,
  meetingCloudTranscriptionMode: ownKeyRouting,
  meetingCloudTranscriptionProvider: line,
  meetingCloudTranscriptionModel: line,
  meetingCloudTranscriptionBaseUrl: address,
  meetingRemoteTranscriptionType: serverType,
  meetingRemoteTranscriptionUrl: address,
  meetingRemoteTranscriptionModel: line,
  uploadTranscriptionMode: speechMode,
  uploadUseLocalWhisper: flag,
  uploadLocalTranscriptionProvider: speechEngine,
  uploadWhisperModel: line,
  uploadParakeetModel: line,
  uploadCohereModel: line,
  uploadCloudTranscriptionMode: ownKeyRouting,
  uploadCloudTranscriptionProvider: line,
  uploadCloudTranscriptionModel: line,
  uploadCloudTranscriptionBaseUrl: address,
  uploadRemoteTranscriptionUrl: address,
  uploadRemoteTranscriptionModel: line,
  allowOpenAIFallback: flag,
  allowLocalFallback: flag,
  fallbackWhisperModel: line,
  assemblyAiStreaming: flag,
  sarvamMode: sarvamMode,
  meetingSarvamMode: sarvamMode,
  uploadSarvamMode: sarvamMode,
  cortiEnvironment: oneOf(["eu", "us"]),
  cortiTenant: urlPart,
  dictationSileroEnabled: flag,
  noteRecordingSileroEnabled: flag,
  meetingSileroEnabled: flag,
  whisperVadThreshold: vad("threshold"),
  whisperVadMinSpeechDurationMs: vad("minSpeechDurationMs"),
  whisperVadMinSilenceDurationMs: vad("minSilenceDurationMs"),
  whisperVadMaxSpeechDurationS: vad("maxSpeechDurationS"),
  whisperVadSpeechPadMs: vad("speechPadMs"),
  whisperVadSamplesOverlap: vad("samplesOverlap"),

  // Language models
  useCleanupModel: flag,
  cleanupMode: llmMode,
  cleanupProvider: line,
  cleanupModel: line,
  cleanupCloudMode: ownKeyRouting,
  cleanupCloudBaseUrl: address,
  cleanupRemoteUrl: address,
  cleanupDisableThinking: flag,
  cleanupReasoningEffort: line,
  noteFormattingMode: llmMode,
  noteFormattingProvider: line,
  noteFormattingModel: line,
  noteFormattingCloudMode: ownKeyRouting,
  noteFormattingCloudBaseUrl: address,
  noteFormattingRemoteUrl: address,
  noteFormattingDisableThinking: flag,
  noteFormattingReasoningEffort: line,
  useDictationTranslation: flag,
  translationMode: llmMode,
  translationProvider: line,
  translationModel: line,
  translationCloudMode: ownKeyRouting,
  translationCloudBaseUrl: address,
  translationRemoteUrl: address,
  translationDisableThinking: flag,
  translationReasoningEffort: line,
  translationSourceLanguage: language,
  translationTargetLanguage: language,
  translationTargets: languageList,
  useDictationAgent: flag,
  dictationAgentMode: llmMode,
  dictationAgentProvider: line,
  dictationAgentModel: line,
  dictationAgentCloudMode: ownKeyRouting,
  dictationAgentCloudBaseUrl: address,
  dictationAgentRemoteUrl: address,
  dictationAgentDisableThinking: flag,
  dictationAgentReasoningEffort: line,
  voiceAgentScreenContext: flag,
  useDictationAgentVisionModel: flag,
  dictationAgentVisionProvider: line,
  dictationAgentVisionModel: line,
  dictationAgentVisionCloudMode: ownKeyRouting,
  dictationAgentVisionCloudBaseUrl: address,
  dictationAgentVisionDisableThinking: flag,
  dictationAgentVisionReasoningEffort: line,
  chatAgentMode: llmMode,
  chatAgentProvider: line,
  chatAgentModel: line,
  chatAgentCloudMode: ownKeyRouting,
  chatAgentCloudBaseUrl: address,
  chatAgentRemoteUrl: address,
  chatAgentDisableThinking: flag,
  chatAgentReasoningEffort: line,
  keepLocalModelLoaded: flag,
  bedrockAuthMode: line,
  bedrockRegion: urlPart,
  bedrockProfile: profileName,
  azureEndpoint: address,
  azureDeploymentName: urlPart,
  azureApiVersion: urlPart,
  vertexAuthMode: line,
  vertexProject: urlPart,
  vertexLocation: urlPart,

  // Prompts and style
  agentName: line,
  "customPrompt.cleanup": text,
  "customPrompt.dictationAgent": text,
  "customPrompt.translate": text,
  "customPrompt.chatAgent": text,
  toneStyleEnabled: flag,
  toneStyles,
  emailDraftTarget: oneOf(EMAIL_DRAFT_TARGET_SETTINGS),

  // Meetings and notes
  autoGenerateNoteTitle: flag,
  defaultSummaryTemplateId: line,
  meetingProcessDetection: flag,
  meetingDetectionIgnoredApps: appList,
  meetingAecEnabled: flag,
  meetingRetranscribeAfterStop: flag,
  meetingTranscribeAfterOnly: flag,
  speakerDiarizationEnabled: flag,
  uploadDiarizationEnabled: flag,
  gcalPrimaryOnly: flag,
  mcalPrimaryOnly: flag,

  // The app
  uiLanguage: oneOf(SUPPORTED_UI_LANGUAGES),
  theme: oneOf(["light", "dark", "auto"]),
  floatingIconAutoHide: flag,
  startMinimized: flag,
  panelStartPosition: oneOf(["bottom-right", "center", "bottom-left"]),
  notificationsEnabled: flag,
  notifyMeetingDetection: flag,
  notifyCalendarReminders: flag,
  autoUpdatesEnabled: flag,
  dataRetentionEnabled: flag,
  saveDiscardedTranscriptions: flag,
  audioRetentionDays: retentionDays,
  transcriptRetentionDays: retentionDays,
} as const;

export type ExportableSetting = keyof typeof EXPORTABLE_SETTINGS;

export const EXPORTABLE_SETTING_KEYS = Object.keys(EXPORTABLE_SETTINGS) as ExportableSetting[];

export const settingsOfKind = (kind: unknown): ExportableSetting[] =>
  EXPORTABLE_SETTING_KEYS.filter((key) => EXPORTABLE_SETTINGS[key] === kind);
