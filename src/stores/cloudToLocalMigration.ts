// OpenWhispr Cloud is gone from JožinWispr. A profile that selected it, or never
// selected anything while it was the default, moves to the local engines.
//
// Runs on every load, after the migrations that still derive "openwhispr" from old
// profiles and before the store reads its modes. Nothing writes that value any more,
// so a second run changes nothing.
import { INFERENCE_SCOPES, type InferenceScopeDefinition } from "../config/inferenceScopes";
import { TRANSCRIPTION_CONTEXT_KEYS } from "../config/transcriptionContexts";

type ProfileStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const CLOUD = "openwhispr";

/** Returns the mode keys it moved. */
export function moveCloudSelectionsToLocal(
  storage: ProfileStorage,
  isLocalLlmProvider: (provider: string) => boolean
): string[] {
  const moved: string[] = [];
  const isCloud = (key: string): boolean => (storage.getItem(key) || CLOUD) === CLOUD;
  const moveMode = (key: string): void => {
    storage.setItem(key, "local");
    moved.push(key);
  };
  // The routing beside a mode only ever says whose key a provider runs on.
  const clearCloudRouting = (key: string | undefined): void => {
    if (key && storage.getItem(key) === CLOUD) storage.setItem(key, "byok");
  };

  for (const keys of TRANSCRIPTION_CONTEXT_KEYS) {
    if (isCloud(keys.mode)) {
      moveMode(keys.mode);
      storage.setItem(keys.useLocal, "true");
    }
    clearCloudRouting(keys.cloudMode);
    if (storage.getItem(keys.provider) === CLOUD) storage.removeItem(keys.provider);
  }

  for (const scope of Object.values(INFERENCE_SCOPES) as InferenceScopeDefinition[]) {
    const { mode, provider, model, cloudMode, cloudBaseUrl, remoteUrl } = scope.storeKeys;
    clearCloudRouting(cloudMode);
    // An optional scope stays off until the user picks its model; it has no mode to move.
    if (scope.optional || !isCloud(mode)) continue;
    const parent = scope.fallbackScope
      ? (INFERENCE_SCOPES as Record<string, InferenceScopeDefinition>)[scope.fallbackScope]
      : undefined;
    if (parent && storage.getItem(mode) === null) {
      // Never chosen: this scope has been running on its parent's setup, and still does.
      // Leftovers of its own were never used, so they mustn't start sending text elsewhere.
      for (const key of [provider, model, cloudBaseUrl, remoteUrl]) {
        if (key) storage.removeItem(key);
      }
      storage.setItem(mode, storage.getItem(parent.storeKeys.mode) ?? "local");
      moved.push(mode);
      continue;
    }
    moveMode(mode);
    // A cloud provider's model can't run locally; a local one picked earlier still can.
    if (!isLocalLlmProvider(storage.getItem(provider) ?? "")) {
      storage.setItem(provider, "");
      storage.setItem(model, "");
    }
  }
  return moved;
}
