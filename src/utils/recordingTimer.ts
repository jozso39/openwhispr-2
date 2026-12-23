import { formatMmSs } from "./formatDuration";

/**
 * The dictation pill's elapsed time, as m:ss. Past the hour the minutes keep
 * counting (75:03), as they do on the meeting timer.
 */
export function formatRecordingElapsed(elapsedMs: number): string {
  return formatMmSs(elapsedMs / 1000).replace(/^0(?=\d:)/, "");
}

/**
 * How long until the shown time changes. Scheduling each tick from the real
 * elapsed time keeps a late timer from skipping a second.
 */
export function msUntilNextSecond(elapsedMs: number): number {
  return 1000 - (elapsedMs % 1000);
}
