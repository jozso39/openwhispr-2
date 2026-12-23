import { useLayoutEffect, useState } from "react";
import { getListeningEntranceTimeline } from "../helpers/voicePillPresentation";

export type ListeningEntrancePhase = "idle" | "thinking" | "expanding" | "settled" | "timer";

/**
 * Drives the recording pill's entrance choreography (thinking → expanding →
 * settled → timer).
 */
export function useListeningEntrancePhase(isRecording: boolean): ListeningEntrancePhase {
  const [phase, setPhase] = useState<ListeningEntrancePhase>("idle");

  useLayoutEffect(() => {
    if (!isRecording) {
      setPhase("idle");
      return undefined;
    }

    setPhase("thinking");
    const timeline = getListeningEntranceTimeline();
    const expansionTimer = setTimeout(() => setPhase("expanding"), timeline.expandAtMs);
    const settledTimer = setTimeout(() => setPhase("settled"), timeline.settleAtMs);
    const revealTimer = setTimeout(() => setPhase("timer"), timeline.timerAtMs);
    return () => {
      clearTimeout(expansionTimer);
      clearTimeout(settledTimer);
      clearTimeout(revealTimer);
    };
  }, [isRecording]);

  return phase;
}
