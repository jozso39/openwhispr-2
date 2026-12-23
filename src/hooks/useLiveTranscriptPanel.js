import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  getLiveTranscriptEntranceTimeline,
  LIVE_TRANSCRIPT_ENTRANCE_TIMING,
  LIVE_TRANSCRIPT_SURFACE_LIMITS,
} from "../helpers/voicePillPresentation";

const LIVE_TRANSCRIPT_SHELL_GROW_MS = 180;
const LIVE_TRANSCRIPT_CLOSE_UNMOUNT_MS = 320;
const LIVE_TRANSCRIPT_FINAL_HIDE_MS = 4000;

/**
 * Owns the panel that holds a finished transcript: the card for a dictation
 * with no text field to paste into, and "View transcript" after an error. It
 * runs the open/close/entrance choreography and the measure-then-reveal
 * pipeline that keeps the text from pushing the panel up before its
 * BrowserWindow catches up.
 */
export function useLiveTranscriptPanel({ resizeToContent, onWillOpen, isRecording }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [text, setText] = useState("");
  const [measurementText, setMeasurementText] = useState("");
  const [entrancePhase, setEntrancePhase] = useState("idle");
  // Why a final transcript is on the panel rather than in the user's app.
  const [notice, setNotice] = useState("");

  const openRef = useRef(open);
  const closeTimerRef = useRef(null);
  const finalHideTimerRef = useRef(null);
  const finalHoldRef = useRef(false);
  const finalHideMsRef = useRef(LIVE_TRANSCRIPT_FINAL_HIDE_MS);
  const openFrameRef = useRef(null);
  const openPromiseRef = useRef(null);
  const openGenerationRef = useRef(0);
  const entranceTimersRef = useRef([]);
  const sourceTextRef = useRef("");
  const contentReadyRef = useRef(false);
  const resizePromiseRef = useRef(Promise.resolve({ success: true }));
  const measurementResizeRef = useRef({
    revision: null,
    promise: Promise.resolve({ success: true }),
  });
  const presentationGenerationRef = useRef(0);

  useLayoutEffect(() => {
    openRef.current = open;
  }, [open]);

  const requestHeight = useCallback(
    (height, revision = null) => {
      const resize = resizeToContent(height);
      resizePromiseRef.current = resize;
      if (revision !== null) {
        measurementResizeRef.current = { revision, promise: resize };
      }
      return resize;
    },
    [resizeToContent]
  );

  const updateText = useCallback((value) => {
    sourceTextRef.current = value;
    if (contentReadyRef.current) setMeasurementText(value);
  }, []);

  const prepareBufferedText = useCallback(() => {
    setMeasurementText(sourceTextRef.current);
  }, []);

  const resumeText = useCallback(() => {
    contentReadyRef.current = true;
    setMeasurementText(sourceTextRef.current);
    setText(sourceTextRef.current);
  }, []);

  const resetText = useCallback(() => {
    sourceTextRef.current = "";
    contentReadyRef.current = false;
    presentationGenerationRef.current += 1;
    measurementResizeRef.current = {
      revision: null,
      promise: Promise.resolve({ success: true }),
    };
    setText("");
    setMeasurementText("");
    setNotice("");
    finalHideMsRef.current = LIVE_TRANSCRIPT_FINAL_HIDE_MS;
  }, []);

  // Pending text is rendered invisibly first. Its real wrapping is
  // measured at the final panel width, the native window settles to that
  // height, and only then does the visible line update. This prevents a new
  // line from pushing the panel upward before its BrowserWindow catches up.
  useLayoutEffect(() => {
    if (!open || !contentReadyRef.current) return undefined;

    const generation = ++presentationGenerationRef.current;
    let firstFrame = 0;
    let measurementFrame = 0;
    let revealFrame = 0;
    firstFrame = requestAnimationFrame(() => {
      measurementFrame = requestAnimationFrame(async () => {
        let measurementResize = null;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const pending = measurementResizeRef.current;
          if (pending.revision === measurementText) {
            measurementResize = pending.promise;
            break;
          }
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        const resizeResult = await (measurementResize ?? resizePromiseRef.current);
        if (resizeResult?.changed) {
          await new Promise((resolve) => setTimeout(resolve, LIVE_TRANSCRIPT_SHELL_GROW_MS));
        }
        if (generation !== presentationGenerationRef.current) return;
        revealFrame = requestAnimationFrame(() => {
          if (generation === presentationGenerationRef.current) {
            setText(measurementText);
          }
        });
      });
    });

    return () => {
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(measurementFrame);
      cancelAnimationFrame(revealFrame);
    };
  }, [measurementText, open]);

  const clearEntranceTimers = useCallback(() => {
    for (const timer of entranceTimersRef.current) clearTimeout(timer);
    entranceTimersRef.current = [];
  }, []);

  const clearFinalHide = useCallback(() => {
    clearTimeout(finalHideTimerRef.current);
    finalHideTimerRef.current = null;
  }, []);

  const close = useCallback(() => {
    clearFinalHide();
    finalHoldRef.current = false;
    openGenerationRef.current += 1;
    // The aborted entrance must not hold back the next one.
    openPromiseRef.current = null;
    cancelAnimationFrame(openFrameRef.current);
    clearEntranceTimers();
    openRef.current = false;
    setOpen(false);
    setEntrancePhase("idle");
    contentReadyRef.current = false;
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setMounted(false);
      resetText();
    }, LIVE_TRANSCRIPT_CLOSE_UNMOUNT_MS);
  }, [clearEntranceTimers, clearFinalHide, resetText]);

  const openPanel = useCallback(() => {
    clearFinalHide();
    if (openRef.current || openPromiseRef.current) return;

    clearTimeout(closeTimerRef.current);
    clearEntranceTimers();
    const generation = ++openGenerationRef.current;
    // Reserve adaptive sizing immediately. The generic size ladder must not
    // issue a recording resize while this entrance is awaiting the
    // native compositor.
    openRef.current = true;
    const openPromise = (async () => {
      // Live Transcript owns an adaptive footprint. Enter at its footer-sized
      // surface instead of flashing a full-size window before measurement.
      await requestHeight(LIVE_TRANSCRIPT_SURFACE_LIMITS.minHeight);
      if (generation !== openGenerationRef.current) return;
      onWillOpen?.();
      contentReadyRef.current = false;
      setText("");
      setEntrancePhase("encapsulate");
      setMounted(true);
      cancelAnimationFrame(openFrameRef.current);
      openFrameRef.current = requestAnimationFrame(() => {
        if (generation !== openGenerationRef.current) return;
        setOpen(true);
        const timeline = getLiveTranscriptEntranceTimeline();
        entranceTimersRef.current = [
          setTimeout(() => setEntrancePhase("horizontal"), timeline.horizontalAtMs),
          setTimeout(() => setEntrancePhase("controls"), timeline.controlsAtMs),
          setTimeout(() => {
            prepareBufferedText();
            setEntrancePhase("prepare");
          }, timeline.prepareAtMs),
        ];

        const finishEntrance = setTimeout(async () => {
          // ResizeObserver has now seen the hidden buffered transcript. Wait
          // for its latest native resize rather than guessing that a fixed
          // measurement delay was long enough on this computer.
          await resizePromiseRef.current;
          if (generation !== openGenerationRef.current) return;
          setEntrancePhase("panel");

          const contentTimer = setTimeout(() => {
            if (generation !== openGenerationRef.current) return;
            setEntrancePhase("content");
          }, LIVE_TRANSCRIPT_ENTRANCE_TIMING.panelExpansionMs + LIVE_TRANSCRIPT_ENTRANCE_TIMING.contentRevealDelayMs);
          const streamTimer = setTimeout(
            () => {
              if (generation !== openGenerationRef.current) return;
              resumeText();
            },
            LIVE_TRANSCRIPT_ENTRANCE_TIMING.panelExpansionMs +
              LIVE_TRANSCRIPT_ENTRANCE_TIMING.contentRevealDelayMs +
              LIVE_TRANSCRIPT_ENTRANCE_TIMING.contentSettleMs
          );
          entranceTimersRef.current.push(contentTimer, streamTimer);
        }, timeline.panelAtMs);
        entranceTimersRef.current.push(finishEntrance);
      });
    })().catch(() => {
      if (generation === openGenerationRef.current) openRef.current = false;
    });
    openPromiseRef.current = openPromise;
    void openPromise.finally(() => {
      if (openPromiseRef.current === openPromise) {
        openPromiseRef.current = null;
      }
    });
  }, [
    clearEntranceTimers,
    clearFinalHide,
    onWillOpen,
    prepareBufferedText,
    requestHeight,
    resumeText,
  ]);

  const scheduleFinalHide = useCallback(() => {
    clearFinalHide();
    finalHideTimerRef.current = setTimeout(() => {
      finalHideTimerRef.current = null;
      if (finalHoldRef.current || !openRef.current) return;
      close();
    }, finalHideMsRef.current);
  }, [clearFinalHide, close]);

  const holdFinal = useCallback(
    (held) => {
      finalHoldRef.current = held;
      if (held) {
        clearFinalHide();
        return;
      }
      if (openRef.current && finalHideTimerRef.current === null) {
        scheduleFinalHide();
      }
    },
    [clearFinalHide, scheduleFinalHide]
  );

  // `notice` says why the text is here; `hideAfterMs` replaces the short final
  // flash for a transcript this panel is the only place to read.
  const showFinalText = useCallback(
    (value, { notice: finalNotice = "", hideAfterMs = LIVE_TRANSCRIPT_FINAL_HIDE_MS } = {}) => {
      const finalText = typeof value === "string" ? value.trim() : "";
      if (!finalText) return;
      updateText(finalText);
      setNotice(finalNotice);
      finalHideMsRef.current = hideAfterMs;
      openPanel();
      scheduleFinalHide();
    },
    [openPanel, scheduleFinalHide, updateText]
  );

  // Errors replace the transcript surface, so unmount it immediately.
  const dismissForError = useCallback(() => {
    clearFinalHide();
    finalHoldRef.current = false;
    openGenerationRef.current += 1;
    openPromiseRef.current = null;
    cancelAnimationFrame(openFrameRef.current);
    clearTimeout(closeTimerRef.current);
    clearEntranceTimers();
    openRef.current = false;
    setOpen(false);
    setMounted(false);
    resetText();
    setEntrancePhase("idle");
  }, [clearEntranceTimers, clearFinalHide, resetText]);

  // The recording owns the pill and its timer, so a card still up from the
  // last dictation goes away when the next one starts.
  useEffect(() => {
    if (isRecording) close();
  }, [close, isRecording]);

  useEffect(
    () => () => {
      clearTimeout(closeTimerRef.current);
      clearFinalHide();
      cancelAnimationFrame(openFrameRef.current);
      clearEntranceTimers();
    },
    [clearEntranceTimers, clearFinalHide]
  );

  return {
    open,
    mounted,
    text,
    measurementText,
    entrancePhase,
    notice,
    openRef,
    requestHeight,
    close,
    holdFinal,
    showFinalText,
    dismissForError,
  };
}
