import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { languageProfileName, useSettingsStore } from "../stores/settingsStore";
import { languageProfileLabel, resolveLanguageProfile } from "../utils/languageProfiles";

const SWITCH_NOTICE_MS = 1800;

/** Keeps the hotkeys registered in main in step with the saved modes. One window owns this. */
function useLanguageProfileHotkeySync(): void {
  const { i18n } = useTranslation();
  const hotkeys = useSettingsStore((settings) =>
    JSON.stringify({
      cycle: settings.languageProfileCycleKey,
      profiles: settings.languageProfiles.map((profile) => ({
        id: profile.id,
        name: languageProfileName(profile),
        hotkey: profile.hotkey,
      })),
    })
  );
  // The first mode's name is translated until it is renamed.
  const uiLanguage = i18n.language;
  useEffect(() => {
    void window.electronAPI?.syncLanguageProfileHotkeys?.(JSON.parse(hotkeys));
  }, [hotkeys, uiLanguage]);
}

/**
 * What the pill shows about modes: the label of the one being recorded, otherwise of the
 * active one, and for a moment after a switch the new mode's name. Nothing with one mode.
 */
export function useLanguageProfilePill({
  isRecording,
  recordingProfileId,
}: {
  isRecording: boolean;
  /** null for a recording that has no mode: the assistant's and translation. */
  recordingProfileId: string | null;
}): { modeLabel: string; switchNotice: string | null } {
  const { t } = useTranslation();
  const profiles = useSettingsStore((settings) => settings.languageProfiles);
  const activeId = useSettingsStore((settings) => settings.activeLanguageProfileId);
  const [switchedTo, setSwitchedTo] = useState<{ id: string } | null>(null);

  useLanguageProfileHotkeySync();

  useEffect(
    () =>
      window.electronAPI?.onCycleLanguageProfile?.(() => {
        // The pill may be hidden while idle, and the switch has to be seen.
        void window.electronAPI?.showDictationPanel?.();
        setSwitchedTo({ id: useSettingsStore.getState().cycleLanguageProfile().id });
      }),
    []
  );

  useEffect(() => {
    if (!switchedTo) return undefined;
    const timer = setTimeout(() => setSwitchedTo(null), SWITCH_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [switchedTo]);

  const shownId = isRecording ? recordingProfileId : resolveLanguageProfile(profiles, activeId).id;
  const mode = switchedTo && languageProfileName(resolveLanguageProfile(profiles, switchedTo.id));
  return {
    modeLabel:
      profiles.length > 1 && shownId
        ? languageProfileLabel(profiles, shownId, languageProfileName)
        : "",
    // A switch while recording applies to the next one, whose label the pill can't show yet.
    switchNotice: mode && isRecording ? t("languageProfiles.nextRecording", { mode }) : mode,
  };
}
