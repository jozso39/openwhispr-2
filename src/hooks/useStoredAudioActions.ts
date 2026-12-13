import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "../components/ui/useToast";

/** A dictation's id, or one recording of a note. */
export type StoredAudioRef = number | { noteId: number; fileName: string };

/** Saving a stored recording as a file, and revealing it, for dictations and notes alike. */
export function useStoredAudioActions() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const notFound = useCallback(
    () => toast({ title: t("controlPanel.history.audioNotFound"), variant: "destructive" }),
    [toast, t]
  );

  const saveAudioAs = useCallback(
    async (ref: StoredAudioRef) => {
      try {
        const result = await window.electronAPI.saveAudioAs(ref);
        if (!result?.success && !result?.canceled) notFound();
      } catch {
        notFound();
      }
    },
    [notFound]
  );

  const showAudioInFolder = useCallback(
    async (ref: StoredAudioRef) => {
      try {
        const result = await window.electronAPI.showAudioInFolder(ref);
        if (!result?.success) notFound();
      } catch {
        notFound();
      }
    },
    [notFound]
  );

  return { saveAudioAs, showAudioInFolder };
}
