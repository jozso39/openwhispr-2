import { useCallback, useEffect, useState } from "react";
import type { PermissionGuideId } from "../../types/permissionGuide";
import {
  ONBOARDING_SESSION_KEY,
  createOnboardingSession,
  parseOnboardingSession,
  type OnboardingSession,
  type OnboardingStepId,
} from "./flow";

function readInitialSession(): OnboardingSession {
  if (typeof window === "undefined") return createOnboardingSession();
  return (
    parseOnboardingSession(localStorage.getItem(ONBOARDING_SESSION_KEY)) ??
    createOnboardingSession()
  );
}

export function useOnboardingSession() {
  const [session, setSession] = useState<OnboardingSession>(readInitialSession);

  useEffect(() => {
    localStorage.setItem(ONBOARDING_SESSION_KEY, JSON.stringify(session));
  }, [session]);

  const goTo = useCallback((currentStepId: OnboardingStepId) => {
    setSession((current) => ({ ...current, currentStepId }));
  }, []);

  const setDictationHotkeyConfirmed = useCallback((dictationHotkeyConfirmed: boolean) => {
    setSession((current) => ({ ...current, resume: { dictationHotkeyConfirmed } }));
  }, []);

  const setScreenContextRequested = useCallback((screenContextRequested: boolean) => {
    setSession((current) => ({ ...current, screenContextRequested }));
  }, []);

  const setPermissionGuide = useCallback((permissionGuide: PermissionGuideId | null) => {
    setSession((current) => ({ ...current, permissionGuide }));
  }, []);

  const clearSession = useCallback(() => {
    localStorage.removeItem(ONBOARDING_SESSION_KEY);
  }, []);

  return {
    session,
    goTo,
    setDictationHotkeyConfirmed,
    setScreenContextRequested,
    setPermissionGuide,
    clearSession,
  };
}
