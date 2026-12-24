/**
 * The settings file: what an export writes and how an import reads it. Pure, so the whole
 * decision (what leaves, what is accepted, what would change) is made before anything is
 * touched. Applying a plan is main's job, at the next start (stagedSettingsImport.js).
 */
import {
  EXPORTABLE_SETTING_KEYS,
  EXPORTABLE_SETTINGS,
  settingsOfKind,
  type ExportableSetting,
} from "../config/exportableSettings";
import { asLine, cleanAddress, hotkeys, isLine } from "../config/settingKinds";
import { NOTE_ACTION_LIMITS } from "../helpers/builtinActions";
import { isKnownActionId, isStockAction } from "../helpers/personalListMerge.js";
import { normalizeSections } from "../helpers/templatePrompts";
import type { ActionItem } from "../types/electron";
import { parseHotkeyList } from "./hotkeys";
import { validateHotkey, type Platform } from "./hotkeyValidator";
import {
  normalizeLanguageProfiles,
  resolveLanguageProfile,
  type LanguageProfile,
} from "./languageProfiles";
import { MAX_SNIPPET_TRIGGER_LENGTH, type Snippet } from "./snippets";

export const SETTINGS_FILE_FORMAT = "openwhispr-plus-settings";
export const SETTINGS_FILE_VERSION = 1;

/** A note template or action as it travels: no row number, no dates. */
export type TransferredAction = Pick<
  ActionItem,
  "client_id" | "kind" | "name" | "description" | "prompt" | "sections" | "icon"
>;

export interface PersonalLists {
  dictionary: string[];
  snippets: Snippet[];
  actions: TransferredAction[];
}

type StoredSettings = Record<string, string | null>;

interface ExportSource extends Omit<PersonalLists, "actions"> {
  /** localStorage. */
  readStorage: (key: string) => string | null;
  /** The settings main keeps a copy of, by the same keys (SETTING_ENV_VARS). */
  mainSettings: Record<string, string>;
  modelListUpdates: boolean;
  actions: ActionItem[];
  appVersion: string;
  exportedAt: string;
}

const readProfiles = (stored: string | null): LanguageProfile[] => {
  try {
    return normalizeLanguageProfiles(JSON.parse(stored ?? "[]"));
  } catch {
    return normalizeLanguageProfiles([]);
  }
};

const MICROPHONE_CHOICE = ["microphoneSelectionMode", "preferBuiltInMic"];

const transferredAction = (action: ActionItem): TransferredAction => ({
  client_id: action.client_id,
  kind: action.kind,
  name: action.name,
  description: action.description,
  prompt: action.prompt,
  sections: action.sections,
  icon: action.icon,
});

const withLines = <T extends object>(model: T): T =>
  Object.fromEntries(
    Object.entries(model).map(([key, value]) => [
      key,
      typeof value === "string" ? asLine(value) : value,
    ])
  ) as T;

/**
 * A mode as it travels. Its addresses get the same cleaning as the ones in Settings, and
 * a stray tab pasted into a name can't make the app's own export unreadable.
 */
const cleanMode = (profile: LanguageProfile): LanguageProfile => ({
  ...profile,
  name: asLine(profile.name),
  transcription: profile.transcription && {
    ...withLines(profile.transcription),
    cloudTranscriptionBaseUrl: cleanAddress(profile.transcription.cloudTranscriptionBaseUrl) ?? "",
  },
  cleanup: profile.cleanup && {
    ...withLines(profile.cleanup),
    cleanupCloudBaseUrl: cleanAddress(profile.cleanup.cleanupCloudBaseUrl) ?? "",
  },
});

/** The text of an export file. A setting that was never chosen is written as null. */
export function buildSettingsFile(source: ExportSource): string {
  // Main's copy is the one in use; the dictation key alone starts from the renderer's.
  const readSetting = (key: string): string | null =>
    key === "dictationKey"
      ? source.readStorage(key) || source.mainSettings[key] || null
      : (source.mainSettings[key] ?? source.readStorage(key));
  const settings: Record<string, unknown> = {};
  // A microphone picked by name belongs to this computer, and so does having picked one.
  const picksMicrophone = readSetting("microphoneSelectionMode") === "specific";
  for (const key of EXPORTABLE_SETTING_KEYS) {
    if (picksMicrophone && MICROPHONE_CHOICE.includes(key)) continue;
    const stored = readSetting(key);
    settings[key] = stored === null ? null : (EXPORTABLE_SETTINGS[key].toFile(stored) ?? null);
  }
  const profiles = readProfiles(readSetting("languageProfiles")).map(cleanMode);
  return JSON.stringify(
    {
      format: SETTINGS_FILE_FORMAT,
      formatVersion: SETTINGS_FILE_VERSION,
      appVersion: source.appVersion,
      exportedAt: source.exportedAt,
      settings,
      modelListUpdates: source.modelListUpdates,
      modes: {
        active: resolveLanguageProfile(profiles, readSetting("activeLanguageProfileId")).id,
        list: profiles,
      },
      dictionary: source.dictionary,
      snippets: source.snippets,
      // The built-in ones ship with the app; only an edited one is the user's.
      actions: source.actions.filter((action) => !isStockAction(action)).map(transferredAction),
    },
    null,
    2
  );
}

export interface SettingsFile extends PersonalLists {
  appVersion: string;
  exportedAt: string;
  settings: Partial<Record<ExportableSetting, string | null>>;
  modelListUpdates: boolean | null;
  profiles: LanguageProfile[];
  activeProfileId: string;
  /** Entries of the lists that couldn't be read and are left out. */
  unreadableEntries: number;
}

export type SettingsFileError =
  | { code: "notJson" | "notSettings" | "newerVersion" }
  /** Settings, or whole sections, that hold something they can't. */
  | { code: "invalid"; fields: string[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const readWord = (value: unknown): string | null =>
  isLine(value) && value.trim() ? value.trim() : null;

const readSnippet = (value: unknown): Snippet | null => {
  if (!isRecord(value) || typeof value.replacement !== "string") return null;
  const trigger = readWord(value.trigger);
  const replacement = value.replacement.trim();
  return trigger && trigger.length <= MAX_SNIPPET_TRIGGER_LENGTH && replacement
    ? { trigger, replacement }
    : null;
};

// The rules a template or action is saved under (resolveActionFields in database.js).
const readAction = (value: unknown): TransferredAction | null => {
  if (!isRecord(value)) return null;
  const { client_id, kind, icon } = value;
  const [name, description, prompt] = [value.name, value.description, value.prompt].map((field) =>
    typeof field === "string" ? field.trim() : ""
  );
  const sections = kind === "template" ? normalizeSections(value.sections) : [];
  const limits = NOTE_ACTION_LIMITS;
  const fits =
    name.length <= limits.name &&
    description.length <= limits.description &&
    prompt.length <= limits.prompt &&
    sections.length <= limits.sections &&
    sections.every(
      ({ heading, instruction }) =>
        heading.length <= limits.heading && instruction.length <= limits.instruction
    );
  if (!isKnownActionId(client_id) || !name || !fits) return null;
  if (kind !== "template" && kind !== "action") return null;
  if (!prompt && sections.length === 0) return null;
  return {
    client_id: client_id as string,
    kind,
    name,
    description,
    prompt,
    sections: sections.length > 0 ? sections : null,
    icon: isLine(icon, 60) && icon ? icon : "sparkles",
  };
};

/** Whether reading kept every known field as it was written. One left out is no loss. */
const readsBack = (read: unknown, written: unknown): boolean =>
  isRecord(read)
    ? isRecord(written) &&
      Object.entries(read).every(
        ([key, value]) => written[key] === undefined || readsBack(value, written[key])
      )
    : read === written;

const isModelChoice = (model: object | null, addressKey: string): boolean =>
  Object.entries(model ?? {}).every(([key, value]) =>
    key === addressKey
      ? cleanAddress(value) !== undefined
      : typeof value !== "string" || isLine(value)
  );

// The file's modes replace the ones here, so one that lost something on the way won't do.
const isReadableMode = (profile: LanguageProfile, written: unknown): boolean =>
  isRecord(written) &&
  written.id === profile.id &&
  readsBack(profile, written) &&
  isLine(profile.id) &&
  isLine(profile.name) &&
  EXPORTABLE_SETTINGS.preferredLanguage.toStorage(profile.language ?? "") !== undefined &&
  hotkeys.toStorage(profile.hotkey) !== undefined &&
  isModelChoice(profile.transcription, "cloudTranscriptionBaseUrl") &&
  isModelChoice(profile.cleanup, "cleanupCloudBaseUrl");

/**
 * Reads an export file, which may have been written by anyone. Unknown keys are ignored.
 * One setting with a value it can't hold refuses the whole file: which engine, provider
 * and address a recording goes to is spread over several keys, and half of such a group
 * would mix the file's choice with this computer's.
 */
export function readSettingsFile(content: string): {
  file?: SettingsFile;
  error?: SettingsFileError;
} {
  let raw: unknown;
  try {
    raw = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    return { error: { code: "notJson" } };
  }
  if (!isRecord(raw) || raw.format !== SETTINGS_FILE_FORMAT)
    return { error: { code: "notSettings" } };
  const version = raw.formatVersion;
  if (typeof version === "number" && version > SETTINGS_FILE_VERSION)
    return { error: { code: "newerVersion" } };

  const invalid: string[] = [];
  if (version !== SETTINGS_FILE_VERSION) invalid.push("formatVersion");

  const settings: SettingsFile["settings"] = {};
  const rawSettings = isRecord(raw.settings) ? raw.settings : null;
  if (!rawSettings) invalid.push("settings");
  for (const key of EXPORTABLE_SETTING_KEYS) {
    if (!rawSettings || !Object.hasOwn(rawSettings, key)) continue;
    const value = rawSettings[key];
    const stored = value === null ? null : EXPORTABLE_SETTINGS[key].toStorage(value);
    if (stored === undefined) invalid.push(key);
    else settings[key] = stored;
  }
  const modelListUpdates = raw.modelListUpdates ?? null;
  if (modelListUpdates !== null && typeof modelListUpdates !== "boolean")
    invalid.push("modelListUpdates");

  const modes = isRecord(raw.modes) && Array.isArray(raw.modes.list) ? raw.modes : null;
  const modeList = (modes?.list ?? []) as unknown[];
  const profiles = normalizeLanguageProfiles(modeList);
  if (
    profiles.length !== modeList.length ||
    !profiles.every((profile, index) => isReadableMode(profile, modeList[index]))
  )
    invalid.push("modes");

  let unreadableEntries = 0;
  const readList = <T>(name: string, read: (value: unknown) => T | null): T[] => {
    const list = raw[name];
    if (!Array.isArray(list)) {
      invalid.push(name);
      return [];
    }
    const entries = list.map(read).filter((entry) => entry !== null);
    unreadableEntries += list.length - entries.length;
    return entries;
  };
  const dictionary = readList("dictionary", readWord);
  const snippets = readList("snippets", readSnippet);
  const actions = readList("actions", readAction);

  if (invalid.length > 0) return { error: { code: "invalid", fields: invalid } };
  return {
    file: {
      appVersion: isLine(raw.appVersion, 40) ? raw.appVersion : "",
      exportedAt:
        isLine(raw.exportedAt, 40) && !Number.isNaN(Date.parse(raw.exportedAt))
          ? raw.exportedAt
          : "",
      settings,
      modelListUpdates: modelListUpdates as boolean | null,
      profiles: profiles.map(cleanMode),
      activeProfileId: resolveLanguageProfile(
        profiles,
        typeof modes?.active === "string" ? modes.active : null
      ).id,
      dictionary,
      snippets,
      actions,
      unreadableEntries,
    },
  };
}

/** What main stages: strings to put in localStorage (null removes one) and list entries. */
export interface SettingsImportPlan extends PersonalLists {
  storage: StoredSettings;
  modelListUpdates: boolean | null;
}

/** What the confirmation found missing on this computer, repeated after the restart. */
export interface SettingsImportNotices {
  missingModels: string[];
  unusableHotkeys: string[];
}

export type SettingsImportResult =
  | { status: "failed" }
  /** `failedHotkeys` could not be registered: another app or the system holds them. */
  | { status: "done"; notices: SettingsImportNotices; failedHotkeys: string[] };

const HOTKEY_SETTINGS = settingsOfKind(hotkeys);

/**
 * What an import does on this computer. A hotkey that can't exist on this kind of computer
 * is left out: a setting then keeps the one it has here, a mode starts without one.
 */
export function planSettingsImport(
  file: SettingsFile,
  platform: Platform
): { plan: SettingsImportPlan; unusableHotkeys: string[] } {
  const unusableHotkeys: string[] = [];
  const isUsable = (value: string | null | undefined): boolean => {
    const unusable = parseHotkeyList(value).filter((key) => !validateHotkey(key, platform).valid);
    unusableHotkeys.push(...unusable);
    return unusable.length === 0;
  };
  const storage: StoredSettings = { ...file.settings };
  for (const key of HOTKEY_SETTINGS) if (!isUsable(storage[key])) delete storage[key];
  const profiles = file.profiles.map((profile) =>
    isUsable(profile.hotkey) ? profile : { ...profile, hotkey: "" }
  );
  return {
    unusableHotkeys: [...new Set(unusableHotkeys)],
    plan: {
      storage: {
        ...storage,
        languageProfiles: JSON.stringify(profiles),
        activeLanguageProfileId: file.activeProfileId,
        // Names the mode whose models are loaded, which is one of the modes being replaced.
        warmLanguageProfileId: null,
      },
      modelListUpdates: file.modelListUpdates,
      dictionary: file.dictionary,
      snippets: file.snippets,
      actions: file.actions,
    },
  };
}
