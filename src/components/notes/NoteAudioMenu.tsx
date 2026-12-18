import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AudioLines, Download, FolderOpen, RefreshCw, Undo2 } from "../icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { useStoredAudioActions } from "../../hooks/useStoredAudioActions";
import { formatBytes } from "../../utils/formatBytes";
import { getCachedPlatform, showInFolderLabelKey } from "../../utils/platform";
import { cn } from "../lib/utils";

type NoteRecording = { fileName: string; sizeBytes: number; recordedAt: number };

interface RetranscribeActions {
  busy: boolean;
  canRestore: boolean;
  onRetranscribe: () => void;
  onRestore: () => void;
}

/**
 * The note's kept meeting recordings, each one saved as a file or revealed on
 * disk, and the transcript made again from them (or the live one put back).
 */
export default function NoteAudioMenu({
  noteId,
  retranscribe,
}: {
  noteId: number;
  retranscribe?: RetranscribeActions;
}) {
  const { t, i18n } = useTranslation();
  const { saveAudioAs, showAudioInFolder } = useStoredAudioActions();
  const [recordings, setRecordings] = useState<NoteRecording[]>([]);

  useEffect(() => {
    let current = true;
    const load = () => {
      void window.electronAPI
        ?.listNoteAudio?.(noteId)
        .then((list) => {
          if (current) setRecordings(list ?? []);
        })
        .catch(() => {});
    };
    load();
    const unsubscribe = window.electronAPI?.onNoteAudioChanged?.((payload) => {
      if (payload?.noteId == null || payload.noteId === noteId) load();
    });
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [noteId]);

  if (recordings.length === 0) return null;

  const label = t("notes.editor.audioRecordings");
  const revealLabel = t(showInFolderLabelKey(getCachedPlatform()));
  const formatTime = (ms: number) =>
    new Date(ms).toLocaleString(i18n.language, { dateStyle: "medium", timeStyle: "short" });

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={label}
          title={label}
          className={cn(
            "flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border",
            "border-brand-solid/15 bg-surface-primary/95 text-primary/70 transition-colors duration-150",
            "hover:border-brand-solid/30 hover:text-primary dark:border-brand-solid/25",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-solid/30"
          )}
        >
          <AudioLines size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-56 p-1">
        {retranscribe && (
          <>
            <DropdownMenuItem
              disabled={retranscribe.busy}
              onSelect={retranscribe.onRetranscribe}
              className="gap-2 text-xs"
            >
              <RefreshCw size={14} className="text-primary/60" />
              {t("notes.retranscribe.menuAction")}
            </DropdownMenuItem>
            {retranscribe.canRestore && (
              <DropdownMenuItem
                disabled={retranscribe.busy}
                onSelect={retranscribe.onRestore}
                className="gap-2 text-xs"
              >
                <Undo2 size={14} className="text-primary/60" />
                {t("notes.retranscribe.restoreAction")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {recordings.map((recording, index) => {
          const ref = { noteId, fileName: recording.fileName };
          return (
            <div key={recording.fileName}>
              {index > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel className="px-2.5 py-1.5 text-xs font-normal text-primary/55">
                {formatTime(recording.recordedAt)} · {formatBytes(recording.sizeBytes, 1)}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void saveAudioAs(ref)} className="gap-2 text-xs">
                <Download size={14} className="text-primary/60" />
                {t("controlPanel.history.saveAudioAs")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void showAudioInFolder(ref)}
                className="gap-2 text-xs"
              >
                <FolderOpen size={14} className="text-primary/60" />
                {revealLabel}
              </DropdownMenuItem>
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
