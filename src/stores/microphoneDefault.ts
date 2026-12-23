// The microphone a profile dictates with: the built-in one unless the user chose
// otherwise, so connecting a headset never switches the input behind their back.
type ProfileStorage = Pick<Storage, "getItem" | "setItem">;

const MICROPHONE_MODES = ["system", "built-in", "specific"] as const;

export type MicrophoneSelectionMode = (typeof MICROPHONE_MODES)[number];

export const DEFAULT_MICROPHONE_MODE: MicrophoneSelectionMode = "built-in";

/** Set once the saved "system" default was moved, so choosing it again later sticks. */
const BUILT_IN_DEFAULT_APPLIED_KEY = "_builtInMicDefaultApplied";

export function isMicrophoneSelectionMode(value: unknown): value is MicrophoneSelectionMode {
  return (MICROPHONE_MODES as readonly unknown[]).includes(value);
}

function savedMode(storage: ProfileStorage): MicrophoneSelectionMode {
  const saved = storage.getItem("microphoneSelectionMode");
  if (isMicrophoneSelectionMode(saved)) return saved;
  // From before the mode existed: two separate settings.
  if (storage.getItem("preferBuiltInMic") === "true") return "built-in";
  const deviceId = storage.getItem("selectedMicDeviceId");
  return deviceId && deviceId !== "default" ? "specific" : DEFAULT_MICROPHONE_MODE;
}

export function migrateMicrophoneSelection(storage: ProfileStorage): void {
  const saved = savedMode(storage);
  // Earlier builds saved "system" on every new profile, so it says nothing about a choice.
  const moveSystemDefault =
    saved === "system" && storage.getItem(BUILT_IN_DEFAULT_APPLIED_KEY) === null;
  const mode = moveSystemDefault ? DEFAULT_MICROPHONE_MODE : saved;
  storage.setItem("microphoneSelectionMode", mode);
  storage.setItem("preferBuiltInMic", String(mode === "built-in"));
  storage.setItem(BUILT_IN_DEFAULT_APPLIED_KEY, "true");
}
