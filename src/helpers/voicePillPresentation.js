import { waveformLaneWidth } from "../components/dictation/waveformMath";
import { LIVE_TRANSCRIPT_SURFACE_LIMITS } from "./voiceSurfaceGeometry.mjs";

export { LIVE_TRANSCRIPT_SURFACE_LIMITS };

// The pill's rendered footprints (px). This is a real cross-process
// contract: WINDOW_SIZES.RECORDING in src/helpers/windowConfig.js sizes the
// native overlay window around the compact recording pill, so these values
// and that window size may only change together.
// The recording pill is a row of lanes: the live waveform, the elapsed time,
// then the mode's label when there is more than one mode. The timer lane fits
// "59:59"; a longer time spills into the space beside it. Every other state
// shows only the mark, with the active mode's label under it.
export const VOICE_PILL_ICON_SIZE = 22;
export const VOICE_PILL_WAVEFORM_BAR_COUNT = 11;
export const VOICE_PILL_LANE_GAP = 6;
export const VOICE_PILL_TIMER_LANE_WIDTH = 36;
// Fits three capitals at 10px.
export const VOICE_PILL_MODE_LANE_WIDTH = 24;
export const VOICE_PILL_MODE_LANE_GAP = 2;
// Both insets include the 1px border. The bars' edge fade makes the waveform
// side look emptier, but its rounded end needs the extra air.
export const VOICE_PILL_WAVEFORM_INSET = 12;
export const VOICE_PILL_TIMER_INSET = 10;

const RECORDING_WIDTH =
  VOICE_PILL_WAVEFORM_INSET +
  waveformLaneWidth(VOICE_PILL_WAVEFORM_BAR_COUNT) +
  VOICE_PILL_LANE_GAP +
  VOICE_PILL_TIMER_LANE_WIDTH +
  VOICE_PILL_TIMER_INSET;

export const VOICE_PILL_FOOTPRINT = Object.freeze({
  idle: Object.freeze({ width: 40, height: 40 }),
  recording: Object.freeze({ width: RECORDING_WIDTH, height: 36 }),
  recordingWithMode: Object.freeze({
    width: RECORDING_WIDTH + VOICE_PILL_MODE_LANE_GAP + VOICE_PILL_MODE_LANE_WIDTH,
    height: 36,
  }),
});

/** The one place that picks a footprint, so the pill and its cancel skin always agree. */
export function resolveVoicePillFootprint({ compact, modeLabel }) {
  if (!compact) return VOICE_PILL_FOOTPRINT.idle;
  return modeLabel ? VOICE_PILL_FOOTPRINT.recordingWithMode : VOICE_PILL_FOOTPRINT.recording;
}

// The hover cancel control that emerges beside the pill (px). Same contract:
// WINDOW_SIZES.RECORDING must fit pill + gap + cancel inside its dock insets,
// or the control clips at the native window bounds.
export const VOICE_PILL_CANCEL = Object.freeze({ size: 28, gap: 8 });

export const LISTENING_ENTRANCE_TIMING = Object.freeze({
  // A brief beat that lets the start frame commit cleanly before the pill
  // expands; BASE and RECORDING share one native box (windowConfig.js), so
  // keeping this short prevents the pill from feeling stuck closed on start.
  thinkingMs: 40,
  expansionMs: 200,
  // Brief settle after expansion so the waveform reveal reads cleanly without
  // making the expanded pill sit blank.
  waveformDelayMs: 20,
});

// The pill's morph between the VOICE_PILL_FOOTPRINT boxes. The cancel
// skin tweens its capsule geometry against the same duration and curve
// (usePillFootprintTween), so a fused outline never drifts off the real pill —
// one definition keeps them from diverging.
export const VOICE_PILL_GROW_EASING = "cubic-bezier(0.2, 0, 0, 1)";
export const VOICE_PILL_GROW_TRANSITION = `${LISTENING_ENTRANCE_TIMING.expansionMs}ms ${VOICE_PILL_GROW_EASING}`;

export const LIVE_TRANSCRIPT_ENTRANCE_TIMING = Object.freeze({
  encapsulateMs: 90,
  encapsulateHoldMs: 15,
  horizontalMs: 160,
  controlsDelayMs: 10,
  controlsRevealMs: 20,
  contentDelayMs: 10,
  measurementSettleMs: 20,
  panelExpansionMs: 160,
  contentRevealDelayMs: 10,
  contentSettleMs: 150,
});

export function getLiveTranscriptEntranceTimeline(timing = LIVE_TRANSCRIPT_ENTRANCE_TIMING) {
  const horizontalAtMs = timing.encapsulateMs + timing.encapsulateHoldMs;
  const controlsAtMs = horizontalAtMs + timing.horizontalMs + timing.controlsDelayMs;
  const prepareAtMs = controlsAtMs + timing.controlsRevealMs + timing.contentDelayMs;
  const panelAtMs = prepareAtMs + timing.measurementSettleMs;
  const contentAtMs = panelAtMs + timing.panelExpansionMs + timing.contentRevealDelayMs;
  return {
    horizontalAtMs,
    controlsAtMs,
    prepareAtMs,
    panelAtMs,
    contentAtMs,
    streamAtMs: contentAtMs + timing.contentSettleMs,
  };
}

export function resolveLiveTranscriptEntrancePresentation(phase) {
  const effectivePhase = phase === "idle" ? "encapsulate" : phase;
  const encapsulating = effectivePhase === "encapsulate";
  const panelExpanded = effectivePhase === "panel" || effectivePhase === "content";
  const controlsVisible =
    effectivePhase === "controls" ||
    effectivePhase === "prepare" ||
    effectivePhase === "panel" ||
    effectivePhase === "content";
  const contentVisible = effectivePhase === "content";

  return {
    coreStage: encapsulating ? "encapsulated" : panelExpanded ? "content" : "footer",
    controlsVisible,
    contentVisible,
  };
}

/**
 * Expanded voice modes only animate horizontally from the two supported edge
 * docks. Keep center on the established right-origin choreography until a
 * dedicated centered transition is designed.
 */
export function resolveVoiceHorizontalDirection(panelStartPosition) {
  return panelStartPosition === "bottom-left" ? "left" : "right";
}

export function resolveVoicePillDock({
  liveTranscriptOpen,
  liveTranscriptEntrancePhase,
  panelStartPosition,
  horizontalDirection = resolveVoiceHorizontalDirection(panelStartPosition),
}) {
  if (liveTranscriptOpen) {
    if (liveTranscriptEntrancePhase === "encapsulate") {
      return `live-transcript-encapsulated-bottom-${horizontalDirection}`;
    }

    // The established right-origin flow carries the pill to the left side as
    // the footer grows leftward. A left-origin flow already occupies that
    // anchor, so keep it fixed while the footer grows rightward around it.
    return "live-transcript-bottom-left";
  }
  if (panelStartPosition === "center") return "center";
  return `bottom-${horizontalDirection}`;
}

export function getListeningEntranceTimeline(timing = LISTENING_ENTRANCE_TIMING) {
  const settleAtMs = timing.thinkingMs + timing.expansionMs;
  return {
    expandAtMs: timing.thinkingMs,
    settleAtMs,
    waveformAtMs: settleAtMs + timing.waveformDelayMs,
  };
}

/**
 * Stage a recording entrance without delaying microphone capture. `idle` is
 * treated as the first thinking frame so a recording edge cannot paint the
 * final expanded waveform before the layout effect starts the timers.
 */
export function resolveListeningEntrancePresentation({ isRecording, phase }) {
  if (!isRecording) {
    return {
      activeState: null,
      collapseToLogo: false,
      compactPill: false,
      waveformVisible: true,
    };
  }

  const effectivePhase = phase === "idle" ? "thinking" : phase;
  if (effectivePhase === "thinking") {
    return {
      // Keep the actual recording state stable across every visual phase. The
      // waveform and the elapsed time run while hidden and their shared
      // reveal changes opacity only; it never changes the pill's layout.
      activeState: "recording",
      collapseToLogo: true,
      compactPill: false,
      waveformVisible: false,
    };
  }

  if (effectivePhase === "expanding" || effectivePhase === "settled") {
    // Both phases render identically on purpose: "settled" exists only as a
    // timing beat that holds the finished footprint before the waveform
    // reveal, so the presentation must not change between them.
    return {
      activeState: "recording",
      collapseToLogo: false,
      compactPill: true,
      waveformVisible: false,
    };
  }

  return {
    activeState: "recording",
    collapseToLogo: false,
    compactPill: true,
    waveformVisible: true,
  };
}

/**
 * Resolve only the active voice presentation. Idle/hover styling remains owned
 * by App because it also depends on pointer and microphone availability state.
 */
export function resolveVoiceActivityPresentation({
  isRecording,
  isProcessing,
  isAssistantVoice,
  assistantThinking,
}) {
  if (isRecording) {
    return { activeState: "recording", compactPill: true, isAgentThinking: false };
  }

  if (assistantThinking || (isAssistantVoice && isProcessing)) {
    return { activeState: "thinking", compactPill: false, isAgentThinking: true };
  }

  if (isProcessing) {
    return { activeState: "thinking", compactPill: false, isAgentThinking: false };
  }

  return { activeState: null, compactPill: false, isAgentThinking: false };
}

/**
 * Keeps the shared pill's action semantics scoped to the surface that owns it.
 * Under the transcript panel the pill is only a mark, unless it is recording.
 */
export function resolveVoicePillInteraction({
  liveTranscriptMounted,
  isRecording,
  isProcessing,
  isHovered = false,
}) {
  const active = Boolean(isRecording) || Boolean(isProcessing);
  return {
    pillInteractive: !liveTranscriptMounted || Boolean(isRecording),
    // Processing counts too, so a stalled step can still be cancelled.
    cancelVisible: active && Boolean(isHovered),
  };
}

export function shouldActivateVoicePill({
  hasDragged,
  liveTranscriptMounted,
  isProcessing,
  isAgentThinking,
}) {
  return Boolean((!hasDragged || liveTranscriptMounted) && !isProcessing && !isAgentThinking);
}

export function isVoicePillActivationKey(key) {
  return key === "Enter" || key === " ";
}
