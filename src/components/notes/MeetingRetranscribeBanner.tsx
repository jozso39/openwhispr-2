import { useTranslation } from "react-i18next";
import { AlertTriangle, AudioLines, Loader2, X } from "../icons";
import { cn } from "../lib/utils";
import type { MeetingRetranscribeStatus } from "../../types/electron";
import type { MeetingRetranscribeNotice } from "../../hooks/useMeetingRetranscribe";

const ERROR_CODES = new Set([
  "NO_AUDIO",
  "NOTE_GONE",
  "NOTE_RECORDING",
  "TOO_LITTLE_SPEECH",
  "PARTLY_KEPT",
  "TRANSCRIPTION_FAILED",
  "POLICY",
  "MODEL_NOT_DOWNLOADED",
  "NO_LOCAL_MODEL",
  "NOTHING_TO_RESTORE",
]);

const ACTION_CLASS =
  "shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium bg-brand-solid/10 text-brand hover:bg-brand-solid/15 active:scale-[0.98] transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-focus";
const DISMISS_CLASS =
  "shrink-0 rounded-sm p-0.5 text-secondary hover:text-primary hover:bg-text-primary/5 active:scale-95 transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-focus";

interface Props {
  status: MeetingRetranscribeStatus | null;
  notice: MeetingRetranscribeNotice | null;
  onCancel: () => void;
  onRestore: () => void;
  onDismiss: () => void;
  className?: string;
}

/** Progress and outcome of re-transcribing a meeting from its saved audio. */
export default function MeetingRetranscribeBanner({
  status,
  notice,
  onCancel,
  onRestore,
  onDismiss,
  className,
}: Props) {
  const { t } = useTranslation();
  const busy = status && status.state !== "idle";
  if (!busy && !notice) return null;

  // "Partly kept" still re-transcribed something: it reads as done, with a note.
  const isError = !busy && notice?.kind === "error" && notice.code !== "PARTLY_KEPT";
  let message: string;
  if (busy) {
    message =
      status.state === "queued"
        ? t("notes.retranscribe.queued")
        : t("notes.retranscribe.running", { percent: Math.round(status.progress * 100) });
  } else if (notice?.kind === "error") {
    const code = ERROR_CODES.has(notice.code) ? notice.code : "FAILED";
    message = t(`notes.retranscribe.errors.${code}`);
  } else if (notice?.kind === "restored") {
    message = t("notes.retranscribe.restored");
  } else {
    message = t("notes.retranscribe.done");
  }
  const offerRestore =
    !busy &&
    status?.canRestore &&
    (notice?.kind === "done" || (notice?.kind === "error" && notice.code === "PARTLY_KEPT"));

  return (
    <div
      className={cn(
        "h-8 mt-2 shrink-0 border-y",
        isError
          ? "border-amber-solid/20 bg-amber-solid/8 dark:bg-amber-solid/10"
          : "border-default/60 bg-surface-secondary/50"
      )}
    >
      <div className={cn(className, "flex h-full items-center gap-2 px-5")}>
        {busy ? (
          <Loader2 aria-hidden="true" className="w-3 h-3 shrink-0 animate-spin text-brand-solid" />
        ) : isError ? (
          <AlertTriangle aria-hidden="true" className="w-3 h-3 shrink-0 text-amber-solid" />
        ) : (
          <AudioLines aria-hidden="true" className="w-3 h-3 shrink-0 text-brand-solid" />
        )}
        <p
          role="status"
          className={cn("text-[11px] flex-1 truncate", isError ? "text-amber" : "text-primary/75")}
        >
          {message}
        </p>
        {busy ? (
          <button type="button" onClick={onCancel} className={ACTION_CLASS}>
            {t("notes.retranscribe.cancel")}
          </button>
        ) : (
          <>
            {offerRestore && (
              <button type="button" onClick={onRestore} className={ACTION_CLASS}>
                {t("notes.retranscribe.restoreAction")}
              </button>
            )}
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t("common.dismiss")}
              className={DISMISS_CLASS}
            >
              <X aria-hidden="true" className="w-3 h-3" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
