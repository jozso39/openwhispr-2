import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "../lib/utils";
import { PillWaveform } from "./PillWaveform";
import { RecordingTimer } from "./RecordingTimer";
import { VoiceIdentityIcon } from "./VoiceIdentityIcon";
import {
  resolveVoicePillFootprint,
  VOICE_PILL_GROW_TRANSITION,
  VOICE_PILL_ICON_SIZE,
  VOICE_PILL_LANE_GAP,
  VOICE_PILL_MODE_LANE_GAP,
  VOICE_PILL_MODE_LANE_WIDTH,
  VOICE_PILL_TIMER_INSET,
  VOICE_PILL_TIMER_LANE_WIDTH,
  VOICE_PILL_WAVEFORM_BAR_COUNT,
  VOICE_PILL_WAVEFORM_INSET,
} from "../../helpers/voicePillPresentation";
import { waveformLaneWidth } from "./waveformMath";

export type VoicePillState =
  "idle" | "hover" | "recording" | "processing" | "thinking" | "unavailable";

interface VoicePillProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  variant: "floating" | "panel";
  state: VoicePillState;
  getAudioLevel: () => number | null;
  expanded?: boolean;
  collapseToLogo?: boolean;
  /** Reveals the recording lanes: the waveform and the elapsed time. */
  waveformVisible?: boolean;
  integratedWithPanel?: boolean;
  /** The cancel button's liquid skin owns the fused surface; go headless. */
  liquidFused?: boolean;
  agentMode?: boolean;
  /** The mode's few letters, after the time or under the resting mark. Empty hides them. */
  modeLabel?: string;
  isDragging?: boolean;
  horizontalDirection?: "left" | "right";
}

// Mirrored by .liquid-cancel-skin[data-pill-state] in dictation-panel.css,
// which redraws this chrome while the cancel skin owns the fused surface —
// change together.
const STATE_APPEARANCE: Record<VoicePillState, string> = {
  idle: "border-hover bg-surface-secondary text-secondary dark:border-default/50",
  hover: "border-hover bg-surface-tertiary text-primary",
  recording: "border-hover bg-surface-secondary text-primary",
  processing: "border-default/60 bg-surface-secondary text-primary/70",
  thinking: "border-default/60 bg-surface-secondary text-primary",
  unavailable: "border-default/60 bg-surface-secondary text-secondary",
};

// The mark and the recording lanes share the pill's center while it resizes, so
// whichever leaves is gone before the other appears.
const LANE_FADE_OUT = "80ms ease-out";
const LANE_FADE_IN = "120ms ease-out 80ms";

const MODE_TEXT = "text-[10px] font-semibold";

/** One persistent control that resizes between the floating and panel layouts. */
export const VoicePill = forwardRef<HTMLDivElement, VoicePillProps>(function VoicePill(
  {
    variant,
    state,
    getAudioLevel,
    expanded = false,
    collapseToLogo = false,
    waveformVisible = true,
    integratedWithPanel = false,
    liquidFused = false,
    agentMode = false,
    modeLabel = "",
    isDragging = false,
    horizontalDirection = "right",
    className,
    style,
    ...props
  },
  ref
) {
  const isRecording = state === "recording";
  const isProcessing = state === "processing";
  const isThinking = state === "thinking";
  const isUnavailable = state === "unavailable";
  // One Signal glow (comet orbit over a breathing halo) serves both
  // identities; only the palette differs. It lights for the real thinking
  // state alone — glowing during the entrance or while listening would read
  // as work already in flight before any transcript exists.
  const showSignalGlow = !isUnavailable && isThinking;
  const isPanel = variant === "panel";
  const collapseToIdentity = collapseToLogo || isThinking;
  const showCompactPill = !collapseToIdentity && (isRecording || expanded);
  const floatingHover = !isPanel && state === "hover";
  const footprint = resolveVoicePillFootprint({ compact: showCompactPill, modeLabel });
  const showModeLane = showCompactPill && Boolean(modeLabel);
  const showRestingMode = !isPanel && Boolean(modeLabel) && (state === "idle" || floatingHover);

  const lanesVisible = showCompactPill && waveformVisible;
  const laneStyle = {
    opacity: lanesVisible ? 1 : 0,
    transition: `width ${VOICE_PILL_GROW_TRANSITION}, margin ${VOICE_PILL_GROW_TRANSITION}, opacity ${lanesVisible ? LANE_FADE_IN : LANE_FADE_OUT}`,
  };

  const pill = (
    <div
      ref={ref}
      className={cn(
        "voice-pill-control relative flex items-center justify-center overflow-hidden rounded-full border",
        "shadow-[var(--shadow-card)]",
        STATE_APPEARANCE[state],
        className
      )}
      style={{
        width: footprint.width,
        height: footprint.height,
        // Centering splits the spare width evenly, so the difference between the
        // two insets goes on the waveform side.
        paddingLeft: showCompactPill ? VOICE_PILL_WAVEFORM_INSET - VOICE_PILL_TIMER_INSET : 0,
        cursor: isProcessing || isThinking ? "not-allowed" : isDragging ? "grabbing" : "pointer",
        // Yields to the fused rule's `box-shadow: none` while the liquid skin
        // owns the chrome — an inline shadow would outrank it and paint a
        // phantom capsule when a de-fusing skin lingers over a hovered pill.
        boxShadow: floatingHover && !liquidFused ? "var(--shadow-card-hover-subtle)" : undefined,
        transition: `width ${VOICE_PILL_GROW_TRANSITION}, height ${VOICE_PILL_GROW_TRANSITION}, padding-left ${VOICE_PILL_GROW_TRANSITION}, background-color 220ms ease-out, border-color 220ms ease-out, box-shadow 220ms ease-out`,
        ...style,
      }}
      data-horizontal-direction={horizontalDirection}
      data-integrated-with-panel={integratedWithPanel || undefined}
      data-liquid-fused={liquidFused || undefined}
      data-agent-mode={agentMode || undefined}
      data-agent-beam-active={(agentMode && isThinking) || undefined}
      {...props}
    >
      <div
        className="pointer-events-none absolute inset-0 bg-gradient-to-br from-text-primary/10 to-transparent transition-opacity duration-200 ease-out"
        style={{ opacity: state === "hover" ? 0.72 : 0 }}
      />

      {/* The recording lanes replace the mark. It stays mounted and its slot
          closes with the pill's growth, so it leaves and returns in place. */}
      <span
        className="voice-pill-identity-slot relative flex shrink-0 items-center justify-center"
        style={{
          width: showCompactPill ? 0 : VOICE_PILL_ICON_SIZE,
          height: VOICE_PILL_ICON_SIZE,
          opacity: showCompactPill ? 0 : 1,
          // Makes room for the mode's label under the mark.
          transform: showRestingMode ? "translateY(-6px) scale(0.8)" : undefined,
          transition: `width ${VOICE_PILL_GROW_TRANSITION}, transform ${VOICE_PILL_GROW_TRANSITION}, opacity ${showCompactPill ? LANE_FADE_OUT : LANE_FADE_IN}`,
        }}
        aria-hidden="true"
      >
        <VoiceIdentityIcon
          size={VOICE_PILL_ICON_SIZE}
          agentMode={agentMode}
          className={cn(
            "transition-[width,height] duration-200",
            state === "idle" && "text-primary",
            (isUnavailable || isProcessing) && "animate-pulse"
          )}
        />
      </span>

      <div
        className="voice-pill-waveform relative h-6 shrink-0 overflow-hidden text-primary"
        style={{
          width: showCompactPill ? waveformLaneWidth(VOICE_PILL_WAVEFORM_BAR_COUNT) : 0,
          ...laneStyle,
        }}
      >
        <PillWaveform
          getLevel={getAudioLevel}
          active={isRecording}
          barCount={VOICE_PILL_WAVEFORM_BAR_COUNT}
        />
      </div>

      <div
        className={cn(
          "voice-pill-timer flex shrink-0 justify-center whitespace-nowrap",
          !showCompactPill && "overflow-hidden"
        )}
        style={{
          width: showCompactPill ? VOICE_PILL_TIMER_LANE_WIDTH : 0,
          marginLeft: showCompactPill ? VOICE_PILL_LANE_GAP : 0,
          ...laneStyle,
        }}
      >
        {/* A lost microphone doesn't end the recording, so its time keeps counting. */}
        <RecordingTimer running={isRecording || isUnavailable} />
      </div>

      <div
        className={cn("voice-pill-mode flex shrink-0 justify-center whitespace-nowrap", MODE_TEXT)}
        style={{
          width: showModeLane ? VOICE_PILL_MODE_LANE_WIDTH : 0,
          marginLeft: showModeLane ? VOICE_PILL_MODE_LANE_GAP : 0,
          ...laneStyle,
          opacity: showModeLane ? laneStyle.opacity : 0,
        }}
        aria-hidden="true"
      >
        {showModeLane && modeLabel}
      </div>

      <span
        className={cn(
          "voice-pill-resting-mode pointer-events-none absolute inset-x-0 bottom-[5px] text-center",
          MODE_TEXT,
          "leading-none"
        )}
        style={{
          opacity: showRestingMode ? 1 : 0,
          transition: `opacity ${showRestingMode ? LANE_FADE_IN : LANE_FADE_OUT}`,
        }}
        aria-hidden="true"
      >
        {showRestingMode && modeLabel}
      </span>

      {isUnavailable && (
        <div className="pointer-events-none absolute inset-0 rounded-full border-2 border-text-primary/30 animate-pulse" />
      )}
    </div>
  );

  return (
    <span className="voice-pill-glow-anchor">
      <span
        aria-hidden="true"
        className="processing-signal-glow"
        data-active={showSignalGlow ? "true" : undefined}
        data-agent={agentMode || undefined}
      >
        <span className="processing-signal-ring" />
      </span>
      {pill}
    </span>
  );
});
