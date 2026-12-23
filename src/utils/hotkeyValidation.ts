import type { TFunction } from "i18next";
import { getValidationMessage, normalizeHotkey } from "./hotkeyValidator";
import { parseHotkeyList } from "./hotkeys";
import { getPlatform } from "./platform";

export interface HotkeySlot {
  id: string;
  /** Names the slot in a conflict message. */
  label: string;
  /** A comma-separated hotkey list (#936). */
  hotkeys: string;
}

/** Why this hotkey can't go in slot `id`: a format error, or another slot that has it. */
export function validateHotkeyForSlot(
  hotkey: string,
  id: string,
  slots: readonly HotkeySlot[],
  t: TFunction
): string | null {
  const platform = getPlatform();
  const formatError = getValidationMessage(hotkey, platform);
  if (formatError) return formatError;

  const normalized = normalizeHotkey(hotkey, platform);
  const taken = slots.find(
    (slot) =>
      slot.id !== id &&
      parseHotkeyList(slot.hotkeys).some((other) => normalizeHotkey(other, platform) === normalized)
  );
  return taken ? t("hotkey.errors.slotConflict", { slot: taken.label }) : null;
}
