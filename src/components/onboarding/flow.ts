import type { PermissionGuideId } from "../../types/permissionGuide";

export const ONBOARDING_SESSION_KEY = "onboardingSessionV2";
const ONBOARDING_FLOW_VERSION = 2;

export type OnboardingStepId = "permissions" | "dictation-hotkey" | "local-setup";

// OpenWhispr+ runs on this computer and has no accounts, so every new user takes the
// same short route: grant access, learn the dictation key, set up the local models.
export const ONBOARDING_ROUTE: readonly OnboardingStepId[] = [
  "permissions",
  "dictation-hotkey",
  "local-setup",
];

export interface OnboardingSession {
  version: typeof ONBOARDING_FLOW_VERSION;
  currentStepId: OnboardingStepId;
  /**
   * The permissions step's screen-context Enable was clicked and the grant has
   * not landed yet. Persisted so the opt-in completes across the quit-and-reopen
   * macOS asks for after granting Screen Recording; cleared once consumed and
   * dropped with the session at finalization.
   */
  screenContextRequested: boolean;
  permissionGuide: PermissionGuideId | null;
  resume: { dictationHotkeyConfirmed: boolean };
}

/**
 * Steps that render in the compact frame. That frame has no footer, so these
 * steps show no progress row and are left out of the count entirely.
 */
export const COMPACT_STEPS: ReadonlySet<OnboardingStepId> = new Set<OnboardingStepId>([
  "permissions",
]);

export type OnboardingWindowMode = "compact" | "expanded" | "local-setup";

/**
 * The window size a step asks main for. Local setup gets a taller window than the
 * other expanded steps: its card, with three 96px rows, would otherwise scroll its
 * heading and button out of view. The card's placeholder renders on the same step,
 * so the window doesn't move when the plan lands.
 */
export function getOnboardingWindowMode(stepId: OnboardingStepId): OnboardingWindowMode {
  if (COMPACT_STEPS.has(stepId)) return "compact";
  return stepId === "local-setup" ? "local-setup" : "expanded";
}

export function createOnboardingSession(): OnboardingSession {
  return {
    version: ONBOARDING_FLOW_VERSION,
    currentStepId: ONBOARDING_ROUTE[0],
    screenContextRequested: false,
    permissionGuide: null,
    resume: { dictationHotkeyConfirmed: false },
  };
}

function isOnboardingStepId(value: unknown): value is OnboardingStepId {
  return ONBOARDING_ROUTE.includes(value as OnboardingStepId);
}

function isPermissionGuideId(value: unknown): value is PermissionGuideId {
  return (
    typeof value === "string" &&
    ["microphone", "accessibility", "system-audio", "screen-context"].includes(value)
  );
}

/**
 * The saved session, or null when there is none to resume. A session saved on a step
 * this route no longer has (the account ones) starts over from the first step.
 */
export function parseOnboardingSession(value: string | null): OnboardingSession | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(value) as Partial<OnboardingSession>;
    if (parsed.version !== ONBOARDING_FLOW_VERSION || !isOnboardingStepId(parsed.currentStepId)) {
      return null;
    }
    return {
      version: ONBOARDING_FLOW_VERSION,
      currentStepId: parsed.currentStepId,
      screenContextRequested: parsed.screenContextRequested === true,
      permissionGuide: isPermissionGuideId(parsed.permissionGuide) ? parsed.permissionGuide : null,
      resume: { dictationHotkeyConfirmed: parsed.resume?.dictationHotkeyConfirmed === true },
    };
  } catch {
    return null;
  }
}

/**
 * True while a persisted onboarding session sits on the step that owns its
 * downloads. The background download tray uses this to keep its hands off
 * them: a tray row would duplicate the step's own progress, and local setup
 * cancels and resumes its queue itself.
 */
export function isDownloadOwningOnboardingStepActive(sessionValue: string | null): boolean {
  return parseOnboardingSession(sessionValue)?.currentStepId === "local-setup";
}

/**
 * A policy refetch normally shows the loading screen, which unmounts onboarding.
 * A rotated token refetches the same account's policy, and unmounting a step that
 * owns downloads would cancel them, so that step stays up through it.
 */
export function keepsOnboardingStepThroughPolicyRefetch(input: {
  showOnboarding: boolean;
  sessionValue: string | null;
  policyAccountId: string | null;
  lastResolvedAccountId: string | null;
}): boolean {
  return (
    input.showOnboarding &&
    input.policyAccountId !== null &&
    input.policyAccountId === input.lastResolvedAccountId &&
    isDownloadOwningOnboardingStepActive(input.sessionValue)
  );
}

export function getNextOnboardingStep(stepId: OnboardingStepId): OnboardingStepId | null {
  return ONBOARDING_ROUTE[ONBOARDING_ROUTE.indexOf(stepId) + 1] ?? null;
}

export function getPreviousOnboardingStep(stepId: OnboardingStepId): OnboardingStepId | null {
  return ONBOARDING_ROUTE[ONBOARDING_ROUTE.indexOf(stepId) - 1] ?? null;
}

export interface OnboardingProgressState {
  /** Zero-based position among the counted steps. */
  index: number;
  /** Number of counted steps in the route. */
  total: number;
}

/** Progress across the steps the user sees a counter on; null on a compact step. */
export function getOnboardingProgress(stepId: OnboardingStepId): OnboardingProgressState | null {
  const counted = ONBOARDING_ROUTE.filter((candidate) => !COMPACT_STEPS.has(candidate));
  const index = counted.indexOf(stepId);
  return index === -1 ? null : { index, total: counted.length };
}
