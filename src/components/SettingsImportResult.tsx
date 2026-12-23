import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { languageProfileName, useSettingsStore } from "../stores/settingsStore";
import { formatHotkeyLabel } from "../utils/hotkeys";
import type { SettingsImportResult as ImportResult } from "../utils/settingsTransfer";
import { SettingsImportNoticeList } from "./settings/SettingsImportDialog";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

async function takeResult(): Promise<ImportResult | null> {
  const settings = useSettingsStore.getState();
  return (
    (await window.electronAPI?.takeSettingsImportResult?.(
      {
        dictation: settings.dictationKey,
        meeting: settings.meetingKey,
        voiceAgent: settings.voiceAgentKey,
        translation: settings.translationKey,
      },
      {
        cycle: settings.languageProfileCycleKey,
        profiles: settings.languageProfiles.map((profile) => ({
          id: profile.id,
          name: languageProfileName(profile),
          hotkey: profile.hotkey,
        })),
      }
    )) ?? null
  );
}

/** After the restart of a settings import: how it went and what is still missing here. */
export default function SettingsImportResult() {
  const { t } = useTranslation();
  const [result, setResult] = useState<ImportResult | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void takeResult().then((taken) => {
      if (!taken) return;
      setResult(taken);
      setOpen(true);
    });
  }, []);

  if (!result) return null;
  const done = result.status === "done";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>
            {done ? t("settingsPage.transfer.done") : t("settingsPage.transfer.failed")}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2 text-sm text-secondary">
          {result.status === "done" ? (
            <>
              <SettingsImportNoticeList {...result.notices} />
              {result.failedHotkeys.length > 0 && (
                <p>
                  {t("settingsPage.transfer.failedHotkeys", {
                    hotkeys: result.failedHotkeys.map(formatHotkeyLabel).join(", "),
                  })}
                </p>
              )}
              <p>{t("settingsPage.transfer.apiKeys")}</p>
            </>
          ) : (
            <p>{t("settingsPage.transfer.failedDescription")}</p>
          )}
        </div>
        <DialogFooter>
          <Button onClick={() => setOpen(false)}>{t("common.close")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
