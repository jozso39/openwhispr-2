import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { languageProfileName, useSettingsStore } from "../stores/settingsStore";
import { validateHotkeyForSlot, type HotkeySlot } from "../utils/hotkeyValidation";

export type FixedHotkeySlot =
  "dictation" | "meeting" | "voiceAgent" | "translation" | "languageProfileCycle";

/** The slot of a mode's own hotkey. */
export const languageProfileHotkeySlot = (id: string): string => `languageProfile:${id}`;

/** Checks a hotkey for one slot against every other hotkey the app has, modes included. */
export function useHotkeySlotValidation(): (slot: string) => (hotkey: string) => string | null {
  const { t } = useTranslation();
  const keys = useSettingsStore(
    useShallow((settings): Record<FixedHotkeySlot, string> => ({
      dictation: settings.dictationKey,
      meeting: settings.meetingKey,
      voiceAgent: settings.voiceAgentKey,
      translation: settings.translationKey,
      languageProfileCycle: settings.languageProfileCycleKey,
    }))
  );
  const profiles = useSettingsStore((settings) => settings.languageProfiles);

  return useCallback(
    (slot) => (hotkey) => {
      const labels: Record<FixedHotkeySlot, string> = {
        dictation: t("settingsPage.general.hotkey.title"),
        meeting: t("settingsPage.general.meetingHotkey.title"),
        voiceAgent: t("settingsPage.general.voiceAgentHotkey.title"),
        translation: t("settingsPage.general.translationHotkey.title"),
        languageProfileCycle: t("languageProfiles.cycleHotkey.title"),
      };
      const slots: HotkeySlot[] = [
        ...(Object.keys(labels) as FixedHotkeySlot[]).map((id) => ({
          id,
          label: labels[id],
          hotkeys: keys[id],
        })),
        ...profiles.map((profile) => ({
          id: languageProfileHotkeySlot(profile.id),
          label: languageProfileName(profile),
          hotkeys: profile.hotkey,
        })),
      ];
      return validateHotkeyForSlot(hotkey, slot, slots, t);
    },
    [t, keys, profiles]
  );
}
