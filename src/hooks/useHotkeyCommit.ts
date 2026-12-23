import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { HotkeyRegistrationResult } from "../stores/settingsStore";

/**
 * Saves a hotkey through a store setter that registers it first. Shows main's translated
 * failure and resolves to a boolean, so HotkeyListInput rolls an unsuccessful one back.
 */
export function useHotkeyCommit(
  showAlertDialog: (options: { title: string; description?: string }) => void
): {
  commitHotkey: (
    setter: (key: string) => Promise<HotkeyRegistrationResult>,
    key: string
  ) => Promise<boolean>;
  isCommitting: boolean;
} {
  const { t } = useTranslation();
  const [isCommitting, setIsCommitting] = useState(false);

  const commitHotkey = async (
    setter: (key: string) => Promise<HotkeyRegistrationResult>,
    key: string
  ): Promise<boolean> => {
    setIsCommitting(true);
    try {
      const result = await setter(key);
      if (!result.success) {
        showAlertDialog({
          title: t("hooks.hotkeyRegistration.titles.notRegistered"),
          description: result.message || t("hooks.hotkeyRegistration.errors.failedToRegister"),
        });
      }
      return result.success;
    } finally {
      setIsCommitting(false);
    }
  };

  return { commitHotkey, isCommitting };
}
