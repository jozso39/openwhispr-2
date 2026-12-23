/**
 * Language profiles: the "modes" on the Modes page. (In code "mode" already means
 * where a model runs: local, providers, self-hosted …)
 *
 * A profile only overrides settings for one dictation. It is laid over the settings
 * when a recording starts and never written into them, since meetings, uploads and
 * notes read the same settings. Whatever a profile leaves unset follows Settings.
 */

import { getLanguageLabel } from "./languageSupport";

/** Settings a profile's own transcription model overrides, under their settings names. */
export interface LanguageProfileTranscription {
  transcriptionMode: "local" | "providers";
  useLocalWhisper: boolean;
  localTranscriptionProvider: "whisper" | "nvidia" | "cohere";
  whisperModel: string;
  parakeetModel: string;
  cohereModel: string;
  cloudTranscriptionMode: string;
  cloudTranscriptionProvider: string;
  cloudTranscriptionModel: string;
  cloudTranscriptionBaseUrl: string;
}

/** Settings a profile's own cleanup model overrides, under their settings names. */
export interface LanguageProfileCleanup {
  useCleanupModel: boolean;
  cleanupMode: "local" | "providers";
  cleanupProvider: string;
  cleanupModel: string;
  cleanupCloudBaseUrl: string;
  cleanupDisableThinking: boolean;
  cleanupReasoningEffort: string;
}

export interface LanguageProfile {
  id: string;
  /** Empty for the first profile until it is renamed; the UI then shows a translated name. */
  name: string;
  /** null follows the language in Settings, "auto" detects it, a code fixes it. */
  language: string | null;
  /** Empty follows the cleanup prompt in Settings. */
  cleanupPrompt: string;
  /** Comma-separated hotkeys that record in this profile. */
  hotkey: string;
  /** null follows Settings. */
  transcription: LanguageProfileTranscription | null;
  /** null follows Settings. */
  cleanup: LanguageProfileCleanup | null;
}

/** The settings a profile reads its starting values from and is laid over. */
export type LanguageProfileSettings = Omit<
  LanguageProfileTranscription,
  "transcriptionMode" | "cloudTranscriptionBaseUrl"
> &
  Omit<LanguageProfileCleanup, "cleanupMode" | "cleanupCloudBaseUrl"> & {
    transcriptionMode: string;
    cloudTranscriptionBaseUrl?: string;
    cleanupMode: string;
    cleanupCloudBaseUrl?: string;
    preferredLanguage: string;
    customPrompts: { cleanup: string };
  };

export const DEFAULT_LANGUAGE_PROFILE_ID = "default";

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const ownModelRoute = (value: unknown): "local" | "providers" =>
  value === "providers" ? "providers" : "local";

function normalizeTranscription(value: unknown): LanguageProfileTranscription | null {
  const raw = record(value);
  if (!raw) return null;
  const transcriptionMode = ownModelRoute(raw.transcriptionMode);
  const engine = raw.localTranscriptionProvider;
  return {
    transcriptionMode,
    useLocalWhisper: transcriptionMode === "local",
    localTranscriptionProvider: engine === "nvidia" || engine === "cohere" ? engine : "whisper",
    whisperModel: text(raw.whisperModel),
    parakeetModel: text(raw.parakeetModel),
    cohereModel: text(raw.cohereModel),
    cloudTranscriptionMode: "byok",
    cloudTranscriptionProvider: text(raw.cloudTranscriptionProvider),
    cloudTranscriptionModel: text(raw.cloudTranscriptionModel),
    cloudTranscriptionBaseUrl: text(raw.cloudTranscriptionBaseUrl),
  };
}

function normalizeCleanup(value: unknown): LanguageProfileCleanup | null {
  const raw = record(value);
  if (!raw) return null;
  return {
    // A profile that names its own cleanup model wants the cleanup.
    useCleanupModel: true,
    cleanupMode: ownModelRoute(raw.cleanupMode),
    cleanupProvider: text(raw.cleanupProvider),
    cleanupModel: text(raw.cleanupModel),
    cleanupCloudBaseUrl: text(raw.cleanupCloudBaseUrl),
    cleanupDisableThinking: raw.cleanupDisableThinking !== false,
    cleanupReasoningEffort: text(raw.cleanupReasoningEffort),
  };
}

export function createLanguageProfile(
  id: string,
  fields: Partial<Omit<LanguageProfile, "id">> = {}
): LanguageProfile {
  return {
    id,
    name: "",
    language: null,
    cleanupPrompt: "",
    hotkey: "",
    transcription: null,
    cleanup: null,
    ...fields,
  };
}

/**
 * Reads stored or imported profiles, keeping only known fields, so nothing else (an API
 * key, say) rides along. There is always at least one: with none stored, a single profile
 * that follows Settings in everything, so a new install behaves as if there were no modes.
 */
export function normalizeLanguageProfiles(value: unknown): LanguageProfile[] {
  const seen = new Set<string>();
  const profiles = (Array.isArray(value) ? value : []).flatMap((entry) => {
    const raw = record(entry);
    const id = text(raw?.id).trim();
    if (!raw || !id || seen.has(id)) return [];
    seen.add(id);
    return [
      createLanguageProfile(id, {
        name: text(raw.name),
        language: text(raw.language) || null,
        cleanupPrompt: text(raw.cleanupPrompt),
        hotkey: text(raw.hotkey),
        transcription: normalizeTranscription(raw.transcription),
        cleanup: normalizeCleanup(raw.cleanup),
      }),
    ];
  });
  return profiles.length > 0 ? profiles : [createLanguageProfile(DEFAULT_LANGUAGE_PROFILE_ID)];
}

/** The profile with this id, or the first one when it is gone. */
export function resolveLanguageProfile(
  profiles: readonly LanguageProfile[],
  id: string | null | undefined
): LanguageProfile {
  return profiles.find((profile) => profile.id === id) ?? profiles[0];
}

/** The profile the cycle hotkey moves to: the next in the list, wrapping round. */
export function nextLanguageProfile(
  profiles: readonly LanguageProfile[],
  activeId: string
): LanguageProfile {
  const index = profiles.indexOf(resolveLanguageProfile(profiles, activeId));
  return profiles[(index + 1) % profiles.length];
}

export function localSpeechModelOf(
  settings: Pick<
    LanguageProfileTranscription,
    "localTranscriptionProvider" | "whisperModel" | "parakeetModel" | "cohereModel"
  >
): string {
  if (settings.localTranscriptionProvider === "nvidia") return settings.parakeetModel;
  if (settings.localTranscriptionProvider === "cohere") return settings.cohereModel;
  return settings.whisperModel;
}

/** False while "its own model" is on but none is picked: such a profile follows Settings. */
export function hasOwnTranscriptionModel(profile: LanguageProfile): boolean {
  const own = profile.transcription;
  if (!own) return false;
  if (own.transcriptionMode === "local") return Boolean(localSpeechModelOf(own));
  // A custom endpoint may serve one unnamed model, so its address is the choice.
  return own.cloudTranscriptionProvider === "custom"
    ? Boolean(own.cloudTranscriptionBaseUrl)
    : Boolean(own.cloudTranscriptionProvider && own.cloudTranscriptionModel);
}

export function hasOwnCleanupModel(profile: LanguageProfile): boolean {
  return Boolean(profile.cleanup?.cleanupProvider && profile.cleanup.cleanupModel);
}

/**
 * The settings one dictation runs on. Returns the same object when the profile overrides
 * nothing, so a single untouched profile is exactly the app without modes.
 */
export function applyLanguageProfile<T extends LanguageProfileSettings>(
  settings: T,
  profile: LanguageProfile | null | undefined
): T {
  if (!profile) return settings;
  const overrides: Partial<LanguageProfileSettings> = {
    ...(profile.language ? { preferredLanguage: profile.language } : {}),
    ...(hasOwnTranscriptionModel(profile) ? profile.transcription : {}),
    ...(hasOwnCleanupModel(profile) ? profile.cleanup : {}),
    ...(profile.cleanupPrompt
      ? { customPrompts: { ...settings.customPrompts, cleanup: profile.cleanupPrompt } }
      : {}),
  };
  return Object.keys(overrides).length > 0 ? { ...settings, ...overrides } : settings;
}

/**
 * The language a profile fixes, which beats the one detected in the text. Undefined for
 * auto, and for a profile that follows Settings: both keep detection as it was.
 */
export function fixedLanguageOf(profile: LanguageProfile | null | undefined): string | undefined {
  return profile?.language && profile.language !== "auto" ? profile.language : undefined;
}

/**
 * What a cleanup request names for a mode with its own prompt or model. Anything it leaves
 * out falls back to Settings. `settings` are the ones the mode is already laid over.
 */
export function languageProfileCleanupRequest(
  settings: LanguageProfileSettings & { cleanupCustomApiKey?: string },
  profile: LanguageProfile | null | undefined
): { cleanupPrompt?: string; provider?: string; baseUrl?: string; customApiKey?: string } {
  if (!profile) return {};
  // A policy may have replaced the mode's model with the managed one.
  const ownModel = !!profile.cleanup && settings.cleanupMode === profile.cleanup.cleanupMode;
  return {
    ...(profile.cleanupPrompt ? { cleanupPrompt: profile.cleanupPrompt } : {}),
    ...(ownModel ? { provider: settings.cleanupProvider } : {}),
    ...(ownModel && settings.cleanupProvider === "custom"
      ? { baseUrl: settings.cleanupCloudBaseUrl, customApiKey: settings.cleanupCustomApiKey }
      : {}),
  };
}

/** What "its own model" starts from: today's choice, when a profile can hold it. */
export function seedTranscription(settings: LanguageProfileSettings): LanguageProfileTranscription {
  return normalizeTranscription(settings) as LanguageProfileTranscription;
}

export function seedCleanup(settings: LanguageProfileSettings): LanguageProfileCleanup {
  const seeded = normalizeCleanup(settings) as LanguageProfileCleanup;
  // A self-hosted or enterprise choice stays in Settings; its model means nothing here.
  return settings.cleanupMode === "local" || settings.cleanupMode === "providers"
    ? seeded
    : { ...seeded, cleanupProvider: "", cleanupModel: "" };
}

/** A name for a new profile that no other one has: "Mode 2", "Mode 3" … */
export function nextLanguageProfileNumber(
  profiles: readonly LanguageProfile[],
  nameFor: (number: number) => string
): number {
  const taken = new Set(profiles.map((profile) => profile.name.trim()));
  let number = profiles.length + 1;
  while (taken.has(nameFor(number))) number += 1;
  return number;
}

const LABEL_LENGTH = 3;

// What a reader sees as one character: a flag or an accented letter is several code points.
const characterSegmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
const charactersOf = (text: string): string[] =>
  Array.from(characterSegmenter.segment(text), ({ segment }) => segment);

function abbreviate(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1 ? words.map((word) => charactersOf(word)[0]).join("") : (words[0] ?? "");
  return charactersOf(letters).slice(0, LABEL_LENGTH).join("").toLocaleUpperCase();
}

/**
 * The few letters the pill shows for a profile: the start of a one-word name ("CZE"), the
 * initials of a longer one ("CM" for "Czech mail"). Profiles that would read alike get
 * their place in the list instead of the last letter, so a switch always shows.
 */
export function languageProfileLabel(
  profiles: readonly LanguageProfile[],
  id: string,
  nameOf: (profile: LanguageProfile) => string
): string {
  const index = profiles.findIndex((profile) => profile.id === id);
  if (index < 0) return "";
  const labels = profiles.map((profile) => abbreviate(nameOf(profile)));
  const label = labels[index];
  if (labels.indexOf(label) === labels.lastIndexOf(label)) return label;
  const place = String(index + 1);
  const letters = charactersOf(label).slice(0, Math.max(0, LABEL_LENGTH - place.length));
  return `${letters.join("")}${place}`;
}

// --- Models picked inside profiles ---
// The model checks (deleted, retired, moved) walk settings keys. A profile's model gets
// a key of its own, so those checks treat it like any other saved choice.

const SELECTION_PREFIX = "languageProfile/";

type SelectionKey = keyof LanguageProfileTranscription | keyof LanguageProfileCleanup;

const selectionKey = (id: string, key: SelectionKey): string => `${SELECTION_PREFIX}${id}/${key}`;

export function parseLanguageProfileSelectionKey(
  key: string
): { id: string; key: SelectionKey } | null {
  if (!key.startsWith(SELECTION_PREFIX)) return null;
  const end = key.lastIndexOf("/");
  return {
    id: key.slice(SELECTION_PREFIX.length, end),
    key: key.slice(end + 1) as SelectionKey,
  };
}

/** Every profile's own model settings, flattened to selection keys. */
export function languageProfileSelections(
  profiles: readonly LanguageProfile[]
): Record<string, unknown> {
  return Object.fromEntries(
    profiles.flatMap((profile) =>
      Object.entries({ ...profile.transcription, ...profile.cleanup }).map(([key, value]) => [
        selectionKey(profile.id, key as SelectionKey),
        value,
      ])
    )
  );
}

export function languageProfileCleanupKeys(profiles: readonly LanguageProfile[]) {
  return profiles
    .filter((profile) => profile.cleanup)
    .map(({ id }) => ({
      mode: selectionKey(id, "cleanupMode"),
      provider: selectionKey(id, "cleanupProvider"),
      model: selectionKey(id, "cleanupModel"),
    }));
}

export function languageProfileCloudSpeechKeys(profiles: readonly LanguageProfile[]) {
  return profiles
    .filter((profile) => profile.transcription)
    .map(({ id }) => ({
      context: "dictation" as const,
      mode: selectionKey(id, "transcriptionMode"),
      provider: selectionKey(id, "cloudTranscriptionProvider"),
      model: selectionKey(id, "cloudTranscriptionModel"),
    }));
}

/** Same order as a settings context: uses local, engine, then its three model slots. */
export function languageProfileLocalSpeechKeys(profiles: readonly LanguageProfile[]) {
  return profiles
    .filter((profile) => profile.transcription)
    .map(
      ({ id }) =>
        [
          selectionKey(id, "useLocalWhisper"),
          selectionKey(id, "localTranscriptionProvider"),
          selectionKey(id, "whisperModel"),
          selectionKey(id, "parakeetModel"),
          selectionKey(id, "cohereModel"),
        ] as const
    );
}

/** Writes one selection back; the other profiles keep their identity. */
export function withLanguageProfileSelection(
  profiles: readonly LanguageProfile[],
  selection: { id: string; key: SelectionKey },
  value: string
): LanguageProfile[] {
  return profiles.map((profile) => {
    if (profile.id !== selection.id) return profile;
    if (profile.transcription && selection.key in profile.transcription)
      return { ...profile, transcription: { ...profile.transcription, [selection.key]: value } };
    if (profile.cleanup && selection.key in profile.cleanup)
      return { ...profile, cleanup: { ...profile.cleanup, [selection.key]: value } };
    return profile;
  });
}

/**
 * Forgets a deleted local speech model, or all of them. A profile left without its own
 * model follows Settings until another is picked.
 */
export function withoutLocalSpeechModel(
  profiles: readonly LanguageProfile[],
  isDeleted: (modelId: string) => boolean
): LanguageProfile[] {
  const keep = (modelId: string): string => (isDeleted(modelId) ? "" : modelId);
  return profiles.map((profile) => {
    const own = profile.transcription;
    if (!own || ![own.whisperModel, own.parakeetModel, own.cohereModel].some(isDeleted))
      return profile;
    return {
      ...profile,
      transcription: {
        ...own,
        whisperModel: keep(own.whisperModel),
        parakeetModel: keep(own.parakeetModel),
        cohereModel: keep(own.cohereModel),
      },
    };
  });
}

/**
 * The mode and language to show with a saved dictation. Nothing while there is only the one
 * built-in mode, which nobody chose; a deleted mode shows the name it was saved with.
 */
export function dictationModeDetails(
  row: {
    language_profile_id?: string | null;
    language_profile_name?: string | null;
    language?: string | null;
  },
  profiles: readonly LanguageProfile[],
  nameOf: (profile: LanguageProfile) => string
): string[] {
  const id = row.language_profile_id;
  if (!id) return [];
  const profile = profiles.find((candidate) => candidate.id === id);
  if (profile && profiles.length === 1) return [];
  const name = profile ? nameOf(profile) : row.language_profile_name;
  const details = [name, getLanguageLabel(row.language)].filter((part): part is string => !!part);
  // A mode is often named after its language: "Czech", not "Czech · Czech".
  return [...new Set(details)];
}
