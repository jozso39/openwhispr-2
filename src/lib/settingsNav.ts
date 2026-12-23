export type SettingsSectionType =
  | "general"
  | "modes"
  | "toneStyle"
  | "hotkeys"
  | "speechToText"
  | "llms"
  | "privacyData"
  | "system"
  | "help";

export type SettingsNavGroup = "general" | "aiModels" | "system";

export interface SettingsNavEntry {
  id: SettingsSectionType;
  group: SettingsNavGroup;
}

// The old AI Models sidebar had four items (transcription, meetings,
// intelligence, agentMode) — they now collapse into two: speechToText + llms.
// Legacy deep-links land on the matching sub-tab via LEGACY_SUB_TAB.
// "dictationAgent" (the Home GPU banner) and "noteFormatting" (a note action's
// error toast) are live deep-links, not legacy aliases.
export const SECTION_ALIASES: Record<string, SettingsSectionType> = {
  aiModels: "llms",
  agentConfig: "llms",
  agentMode: "llms",
  dictationAgent: "llms",
  intelligence: "llms",
  meetings: "llms",
  noteFormatting: "llms",
  prompts: "llms",
  transcription: "speechToText",
  uploadTranscription: "speechToText",
  noteRecording: "speechToText",
  softwareUpdates: "system",
  privacy: "privacyData",
  permissions: "privacyData",
  developer: "system",
  support: "help",
  feedback: "help",
};

export const LEGACY_SUB_TAB: Record<string, string> = {
  transcription: "dictation",
  uploadTranscription: "upload",
  noteRecording: "noteRecording",
  dictationAgent: "dictationAgent",
  meetings: "noteFormatting",
  noteFormatting: "noteFormatting",
  intelligence: "dictationCleanup",
  agentMode: "chatIntelligence",
  agentConfig: "chatIntelligence",
  aiModels: "dictationCleanup",
  prompts: "dictationCleanup",
};

/** Where Settings opens when no section, or one that no longer exists, is asked for. */
export const DEFAULT_SETTINGS_SECTION: SettingsSectionType = "general";

export const SETTINGS_NAV: readonly SettingsNavEntry[] = [
  { id: "general", group: "general" },
  { id: "modes", group: "general" },
  { id: "toneStyle", group: "general" },
  { id: "hotkeys", group: "general" },
  { id: "speechToText", group: "aiModels" },
  { id: "llms", group: "aiModels" },
  { id: "privacyData", group: "system" },
  { id: "system", group: "system" },
  { id: "help", group: "system" },
];

export function resolveSettingsSection(requested?: string): SettingsSectionType {
  const section = requested && (SECTION_ALIASES[requested] ?? requested);
  return SETTINGS_NAV.find((entry) => entry.id === section)?.id ?? DEFAULT_SETTINGS_SECTION;
}
