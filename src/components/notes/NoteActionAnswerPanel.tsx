import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Loader2, X } from "../icons";
import { Button } from "../ui/button";
import { MarkdownRenderer } from "../ui/MarkdownRenderer";
import type { ActionItem } from "../../types/electron";
import { getActionName } from "../../stores/actionStore";
import { getActionIcon } from "./actionIcons";

const COPIED_FEEDBACK_MS = 1500;

interface NoteActionAnswerPanelProps {
  action: ActionItem | null;
  /** The reply, once the run has finished. */
  text: string | null;
  running: boolean;
  onStop: () => void;
  onClose: () => void;
}

/** An action's reply under the note, ready to copy. It never changes the note. */
export default function NoteActionAnswerPanel({
  action,
  text,
  running,
  onStop,
  onClose,
}: NoteActionAnswerPanelProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(copiedTimer.current ?? undefined), []);
  useEffect(() => setCopied(false), [text]);

  const copy = async () => {
    if (!text) return;
    const result = await window.electronAPI?.writeClipboard?.(text);
    if (result && result.success === false) return;
    setCopied(true);
    clearTimeout(copiedTimer.current ?? undefined);
    copiedTimer.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
  };

  const Icon = action ? getActionIcon(action) : null;
  const name = action ? getActionName(action, t) : "";

  return (
    <section
      aria-label={t("notes.actions.answer.label")}
      aria-busy={running}
      className="pointer-events-auto mx-auto mb-3 flex max-h-[45vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-default bg-surface-primary shadow-(--shadow-glass)"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-default px-4 py-2">
        {Icon && <Icon size={14} className="shrink-0 text-brand-solid" aria-hidden="true" />}
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-primary" dir="auto">
          {name}
        </h2>
        {running ? (
          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onStop}>
            {t("notes.actions.answer.stop")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 px-2 text-xs"
            onClick={() => void copy()}
            disabled={!text}
          >
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? t("common.copied") : t("common.copy")}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={running ? () => (onStop(), onClose()) : onClose}
        >
          <X size={14} aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-0 overflow-y-auto px-4 py-3 text-sm text-primary" dir="auto">
        {running || !text ? (
          <p className="flex items-center gap-2 text-secondary" aria-live="polite">
            <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden="true" />
            {t("notes.actions.answer.working")}
          </p>
        ) : (
          <div className="select-text">
            <MarkdownRenderer content={text} />
          </div>
        )}
      </div>
    </section>
  );
}
