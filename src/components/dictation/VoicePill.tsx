import { forwardRef, type HTMLAttributes } from "react";
import { cn } from "../lib/utils";
import { RecordingTimer } from "./RecordingTimer";
import { VoiceIdentityIcon } from "./VoiceIdentityIcon";
import {
  VOICE_PILL_FOOTPRINT,
  VOICE_PILL_GROW_TRANSITION,
  VOICE_PILL_ICON_SIZE,
  VOICE_PILL_LANE_GAP,
  VOICE_PILL_TIMER_LANE_WIDTH,
} from "../../helpers/voicePillPresentation";

export type VoicePillState =
  "idle" | "hover" | "recording" | "processing" | "thinking" | "unavailable";

interface VoicePillProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  variant: "floating" | "panel";
  state: VoicePillState;
  expanded?: boolean;
  collapseToLogo?: boolean;
  timerVisible?: boolean;
  integratedWithPanel?: boolean;
  /** The cancel button's liquid skin owns the fused surface; go headless. */
  liquidFused?: boolean;
  agentMode?: boolean;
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

/** One persistent control that resizes between the floating and panel layouts. */
export const VoicePill = forwardRef<HTMLDivElement, VoicePillProps>(function VoicePill(
  {
    variant,
    state,
    expanded = false,
    collapseToLogo = false,
    timerVisible = true,
    integratedWithPanel = false,
    liquidFused = false,
    agentMode = false,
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
  const footprint = showCompactPill ? VOICE_PILL_FOOTPRINT.recording : VOICE_PILL_FOOTPRINT.idle;

  const pill = (
    <div
      ref={ref}
      className={cn(
        "voice-pill-control relative flex items-center justify-center overflow-hidden rounded-full border",
        showCompactPill && "pr-1.5",
        "shadow-[var(--shadow-card)]",
        STATE_APPEARANCE[state],
        className
      )}
      style={{
        width: footprint.width,
        height: footprint.height,
        cursor: isProcessing || isThinking ? "not-allowed" : isDragging ? "grabbing" : "pointer",
        // Yields to the fused rule's `box-shadow: none` while the liquid skin
        // owns the chrome — an inline shadow would outrank it and paint a
        // phantom capsule when a de-fusing skin lingers over a hovered pill.
        boxShadow: floatingHover && !liquidFused ? "var(--shadow-card-hover-subtle)" : undefined,
        transition: `width ${VOICE_PILL_GROW_TRANSITION}, height ${VOICE_PILL_GROW_TRANSITION}, padding-left ${VOICE_PILL_GROW_TRANSITION}, padding-right ${VOICE_PILL_GROW_TRANSITION}, background-color 220ms ease-out, border-color 220ms ease-out, box-shadow 220ms ease-out`,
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

      <span
        className="voice-pill-identity-slot relative inline-block shrink-0 transition-[width,height] duration-200"
        style={{ width: VOICE_PILL_ICON_SIZE, height: VOICE_PILL_ICON_SIZE }}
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
        className={cn(
          "voice-pill-timer flex shrink-0 justify-center whitespace-nowrap",
          !showCompactPill && "overflow-hidden"
        )}
        style={{
          width: showCompactPill ? VOICE_PILL_TIMER_LANE_WIDTH : 0,
          marginLeft: showCompactPill ? VOICE_PILL_LANE_GAP : 0,
          transition: `width ${VOICE_PILL_GROW_TRANSITION}, margin ${VOICE_PILL_GROW_TRANSITION}`,
        }}
      >
        {/* A lost microphone doesn't end the recording, so its time keeps counting. */}
        <RecordingTimer
          running={isRecording || isUnavailable}
          className={cn(
            "transition-opacity duration-150 ease-out",
            showCompactPill && timerVisible ? "opacity-100" : "opacity-0"
          )}
        />
      </div>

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
