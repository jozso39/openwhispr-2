import { useLayoutEffect, useState } from "react";
import { cn } from "../lib/utils";
import { formatRecordingElapsed, msUntilNextSecond } from "../../utils/recordingTimer";

interface RecordingTimerProps {
  /** The time restarts from 0:00 on each false → true edge and freezes on stop. */
  running: boolean;
  className?: string;
}

/**
 * Counts from the moment the recording shows, not from AudioManager's
 * recordingStartTime: pre-roll back-dates that one to the key press, so the
 * first time shown could already be past 0:00.
 */
export function RecordingTimer({ running, className }: RecordingTimerProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useLayoutEffect(() => {
    if (!running) return undefined;
    const startedAt = performance.now();
    let timer: ReturnType<typeof setTimeout>;
    const show = (elapsed: number) => {
      setElapsedMs(elapsed);
      timer = setTimeout(() => show(performance.now() - startedAt), msUntilNextSecond(elapsed));
    };
    show(0);
    return () => clearTimeout(timer);
  }, [running]);

  return (
    <span dir="ltr" className={cn("text-[13px] font-medium tabular-nums", className)}>
      {formatRecordingElapsed(elapsedMs)}
    </span>
  );
}
