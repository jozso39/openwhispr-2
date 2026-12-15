import type { SettingsState } from "../stores/settingsStore";
import type { CloudReasonPurpose } from "../types/electron";

export interface InferenceScopeStoreKeys {
  mode: keyof SettingsState;
  provider: keyof SettingsState;
  model: keyof SettingsState;
  cloudMode?: keyof SettingsState;
  cloudBaseUrl?: keyof SettingsState;
  remoteUrl?: keyof SettingsState;
  customApiKey?: keyof SettingsState;
  disableThinking?: keyof SettingsState;
  reasoningEffort?: keyof SettingsState;
}

export type ModelCapability = "tools" | "image";

export interface InferenceScopeDefinition {
  storeKeys: InferenceScopeStoreKeys;
  fallbackScope?: string;
  /** Server-side fallback chain OpenWhispr Cloud answers this scope on. */
  cloudPurpose: CloudReasonPurpose;
  /**
   * Inert until the user picks its own model, inheriting the fallback scope
   * meanwhile. Policy never invents that choice, and a policy that moves the
   * chosen provider clears the model so the override asks to be picked again:
   * an invented target would switch the override on and capture requests for
   * a provider with no key. Only for scopes whose every offered mode needs a
   * model, since a cloud mode counts as chosen with none.
   */
  optional?: true;
  /**
   * What this scope's requests ask of a model beyond text: chat sends tools to
   * every cloud model, and the vision override also sends a screenshot. Only
   * OpenRouter's list reads it: an image need picks the tested vision list, and a
   * tools need also drops models whose catalog entry has lost tool support.
   */
  modelNeeds?: readonly ModelCapability[];
}

export const INFERENCE_SCOPES = {
  dictationCleanup: {
    cloudPurpose: "cleanup",
    storeKeys: {
      mode: "cleanupMode",
      provider: "cleanupProvider",
      model: "cleanupModel",
      cloudMode: "cleanupCloudMode",
      cloudBaseUrl: "cleanupCloudBaseUrl",
      remoteUrl: "cleanupRemoteUrl",
      customApiKey: "cleanupCustomApiKey",
      disableThinking: "cleanupDisableThinking",
      reasoningEffort: "cleanupReasoningEffort",
    },
  },
  noteFormatting: {
    cloudPurpose: "noteFormatting",
    storeKeys: {
      mode: "noteFormattingMode",
      provider: "noteFormattingProvider",
      model: "noteFormattingModel",
      cloudMode: "noteFormattingCloudMode",
      cloudBaseUrl: "noteFormattingCloudBaseUrl",
      remoteUrl: "noteFormattingRemoteUrl",
      customApiKey: "noteFormattingCustomApiKey",
      disableThinking: "noteFormattingDisableThinking",
      reasoningEffort: "noteFormattingReasoningEffort",
    },
    fallbackScope: "dictationCleanup",
  },
} as const satisfies Record<string, InferenceScopeDefinition>;

export type InferenceScope = keyof typeof INFERENCE_SCOPES;

/**
 * Whether a scope in this mode runs its provider/model pair against a cloud
 * catalog. Self-hosted, local and enterprise modes share the model key but can
 * keep an old cloud provider, so catalog repairs must leave them alone.
 */
export function usesCloudModelCatalog(mode: unknown): boolean {
  return mode === "providers" || mode === "openwhispr";
}
