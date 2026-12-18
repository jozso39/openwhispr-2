import { useCallback, useEffect, useRef, useState } from "react";
import type { MeetingRetranscribeStatus } from "../types/electron";
import { getMeetingRetranscribeOptions } from "../stores/meetingRecordingStore";

export type MeetingRetranscribeNotice =
  | { kind: "done" }
  | { kind: "restored" }
  | { kind: "error"; code: string };

/** A note's re-transcription from its saved audio: status, notices and actions. */
export function useMeetingRetranscribe(noteId: number) {
  const [status, setStatus] = useState<MeetingRetranscribeStatus | null>(null);
  const [notice, setNotice] = useState<MeetingRetranscribeNotice | null>(null);
  const wasBusy = useRef(false);

  useEffect(() => {
    let current = true;
    wasBusy.current = false;
    setNotice(null);
    const apply = (next: MeetingRetranscribeStatus | null) => {
      if (!current || !next || next.noteId !== noteId) return;
      setStatus(next);
      const busy = next.state !== "idle";
      if (wasBusy.current && !busy) {
        setNotice(next.error ? { kind: "error", code: next.error } : { kind: "done" });
      }
      wasBusy.current = busy;
    };
    const load = () => {
      void window.electronAPI
        ?.getMeetingRetranscribeStatus?.(noteId)
        .then(apply)
        .catch(() => {});
    };
    load();
    const unsubscribeStatus = window.electronAPI?.onMeetingRetranscribeStatus?.(apply);
    const unsubscribeAudio = window.electronAPI?.onNoteAudioChanged?.((payload) => {
      if (payload?.noteId == null || payload.noteId === noteId) load();
    });
    return () => {
      current = false;
      unsubscribeStatus?.();
      unsubscribeAudio?.();
    };
  }, [noteId]);

  const start = useCallback(async () => {
    setNotice(null);
    const options = getMeetingRetranscribeOptions();
    if (!options) {
      setNotice({ kind: "error", code: "NO_LOCAL_MODEL" });
      return;
    }
    const result = await window.electronAPI?.queueMeetingRetranscribe?.(noteId, options);
    if (result && !result.success) {
      setNotice({ kind: "error", code: result.error || "FAILED" });
    }
  }, [noteId]);

  const cancel = useCallback(async () => {
    wasBusy.current = false;
    await window.electronAPI?.cancelMeetingRetranscribe?.(noteId);
  }, [noteId]);

  const restore = useCallback(async () => {
    const result = await window.electronAPI?.restoreLiveTranscript?.(noteId);
    setNotice(
      result?.success ? { kind: "restored" } : { kind: "error", code: result?.error || "FAILED" }
    );
  }, [noteId]);

  return {
    status,
    notice,
    dismissNotice: () => setNotice(null),
    start,
    cancel,
    restore,
  };
}
