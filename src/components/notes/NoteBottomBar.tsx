import { useEffect, useRef } from "react";
import { cn } from "../lib/utils";
import { observeBottomBarHeight } from "./floatingChatLayout";

const RECORDING_SURFACE = "bg-surface-primary/95 shadow-(--shadow-glass)";

interface NoteBottomBarProps {
  isRecording: boolean;
  /** The note's actions as one-click chips, shown on a card along the bottom. */
  actionChips?: React.ReactNode;
  /** An action's answer, shown above the chips. */
  answerPanel?: React.ReactNode;
  callout?: React.ReactNode;
  footnote?: React.ReactNode;
}

export default function NoteBottomBar({
  isRecording,
  actionChips,
  answerPanel,
  callout,
  footnote,
}: NoteBottomBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    const container = bar?.parentElement;
    if (!bar || !container) return;
    return observeBottomBarHeight({ bar, container });
  }, []);

  return (
    <div
      ref={barRef}
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-0 z-20 px-5 pt-6",
        footnote ? "pb-1.5" : "pb-7"
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-surface-primary from-45% to-transparent"
      />
      {answerPanel && <div className="relative">{answerPanel}</div>}
      {callout && !answerPanel && (
        <div className="pointer-events-auto relative mb-3 flex justify-center">{callout}</div>
      )}
      {actionChips && (
        <div
          className={cn(
            "pointer-events-auto relative mx-auto w-fit max-w-full min-w-0 rounded-3xl border border-default px-1.5 py-1.5",
            isRecording ? RECORDING_SURFACE : "bg-surface-primary shadow-(--shadow-glass)"
          )}
        >
          {actionChips}
        </div>
      )}
      {footnote && (
        <div className="relative mt-1.5 flex h-4 select-none items-center justify-center gap-1 text-[10px] text-secondary/70">
          {footnote}
        </div>
      )}
    </div>
  );
}
