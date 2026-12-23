import React, { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import App from "./App.jsx";
import appLogo from "./assets/logo.svg";
import MeetingNotificationOverlay from "./components/MeetingNotificationOverlay.tsx";
import { PermissionGuideOverlay } from "./components/onboarding/PermissionGuideOverlay";
import BackgroundModelDownloadTray from "./components/onboarding/BackgroundModelDownloadTray.tsx";
import { SettingsHost } from "./components/SettingsHost.tsx";
import {
  keepsOnboardingStepThroughPolicyRefetch,
  ONBOARDING_SESSION_KEY,
} from "./components/onboarding/flow";
import { useAuth } from "./hooks/useAuth";
import { useControlPanelWindowDrag } from "./hooks/useControlPanelWindowDrag";
import { useTheme } from "./hooks/useTheme";
import { mirrorActiveAccountScope } from "./lib/accountScopeMirror";
import { usePolicyStore } from "./stores/policyStore";
import { useSettingsStore } from "./stores/settingsStore";
import { resolveSettledControlPanelWindowMode } from "./utils/controlPanelWindowMode.ts";
import { isAgentWindow, isControlPanelWindow } from "./utils/windowContext.ts";

const isOnboardingInProgress = () => localStorage.getItem(ONBOARDING_SESSION_KEY) !== null;

const ControlPanel = React.lazy(() => import("./components/ControlPanel.tsx"));
const OnboardingFlow = React.lazy(() => import("./components/OnboardingFlow.tsx"));
const AgentWindow = React.lazy(() => import("./components/agent/AgentWindow.tsx"));

export default function AppRouter() {
  useTheme();
  const { t } = useTranslation();
  const deviceReady = usePolicyStore((state) => state.deviceReady);
  const policyCode = usePolicyStore((state) => state.code);
  const policyStatus = usePolicyStore((state) => state.status);
  const localOnly = usePolicyStore((state) => state.localOnly);
  useEffect(() => {
    void usePolicyStore.getState().bootstrap();
  }, []);
  useEffect(() => {
    if (
      deviceReady &&
      isControlPanelWindow() &&
      (policyCode === "DEVICE_POLICY_INVALID" || (localOnly && policyStatus === "error"))
    )
      void window.electronAPI?.setOnboardingWindowMode?.("restore");
  }, [deviceReady, policyCode, localOnly, policyStatus]);
  if (!deviceReady) return <LoadingFallback />;
  if (policyCode === "DEVICE_POLICY_INVALID") {
    return <LoadingFallback message={t("common.devicePolicyInvalid")} error />;
  }
  if (localOnly && policyStatus === "error") {
    return <LoadingFallback error message={t("common.managedPolicyConflict")} />;
  }
  const params = window.location.search;

  if (params.includes("permission-guide=true")) return <PermissionGuideOverlay />;

  if (params.includes("meeting-notification=true")) {
    return <MeetingNotificationOverlay />;
  }

  // Before MainApp: it reports the onboarding state, which only the dictation
  // window and the control panel may do.
  if (isAgentWindow()) {
    return (
      <Suspense fallback={null}>
        <AgentWindow />
      </Suspense>
    );
  }

  return <MainApp />;
}

function MainApp() {
  const { t } = useTranslation();
  const { isSignedIn, isGracePeriodOnly, isLoaded: authLoaded } = useAuth();
  const policyStatus = usePolicyStore((state) => state.status);
  const localOnly = usePolicyStore((state) => state.localOnly);
  const requireSignIn = usePolicyStore((state) => state.requireSignIn);
  const policyResolved =
    !isSignedIn ||
    policyStatus === "managed" ||
    policyStatus === "unmanaged" ||
    policyStatus === "error";
  const autoSyncReady = authLoaded && policyResolved && !localOnly;

  const [showOnboarding, setShowOnboarding] = useState(false);
  const policyAccountId = usePolicyStore((state) => state.accountId);
  const lastResolvedPolicyAccount = useRef(null);
  useEffect(() => {
    if (policyResolved && isSignedIn) lastResolvedPolicyAccount.current = policyAccountId;
  }, [isSignedIn, policyAccountId, policyResolved]);
  const isWaitingForPolicyStart =
    isSignedIn &&
    !policyResolved &&
    !keepsOnboardingStepThroughPolicyRefetch({
      showOnboarding,
      sessionValue: localStorage.getItem(ONBOARDING_SESSION_KEY),
      policyAccountId,
      lastResolvedAccountId: lastResolvedPolicyAccount.current,
    });
  const [isLoading, setIsLoading] = useState(true);

  const isControlPanel = isControlPanelWindow();
  const isDictationPanel = !isControlPanel;
  // Covers every surface this window hosts: onboarding, the panel.
  useControlPanelWindowDrag(isControlPanel);

  useEffect(() => {
    // Dictation supplies startup preferences, including on a hidden launch.
    // Opening the control panel can retry a destination that was unavailable.
    const { noteFilesEnabled, noteFilesPath } = useSettingsStore.getState();
    void window.electronAPI?.noteFilesSetEnabled?.(noteFilesEnabled, noteFilesPath || undefined, {
      startup: true,
    });
  }, []);

  useEffect(() => {
    if (isControlPanel) {
      import("./components/ControlPanel.tsx").catch(() => {});

      if (!localStorage.getItem("onboardingCompleted")) {
        import("./components/OnboardingFlow.tsx").catch(() => {});
      }
    }

    // Sync starts only after auth settles, so a new bearer token cannot touch
    // the previous account's rows while validation is still running. A failed
    // (guest/offline) resolution also counts as settled: canSync() then no-ops
    // because no validated auth context exists.
    if (autoSyncReady) {
      import("./services/SyncService.js")
        .then(({ syncService }) => syncService.startAutoSync())
        .catch(() => {});
    }
  }, [autoSyncReady, isControlPanel]);

  useEffect(() => {
    // The dictation window cannot resolve a session (see mirrorActiveAccountScope),
    // so its policy and managed identity follow the main process's account scope.
    if (!isDictationPanel) return;
    return mirrorActiveAccountScope();
  }, [isDictationPanel]);

  useEffect(() => {
    if (!authLoaded) return;

    const onboardingCompleted = localStorage.getItem("onboardingCompleted") === "true";
    const isReturningUser =
      !onboardingCompleted && isSignedIn && !isGracePeriodOnly && !isOnboardingInProgress();

    if (isReturningUser) {
      localStorage.setItem("onboardingCompleted", "true");
    }

    const resolved = localStorage.getItem("onboardingCompleted") === "true";

    if (isControlPanel && !resolved) setShowOnboarding(true);

    if (isDictationPanel && !resolved) {
      // Keep the dictation overlay hidden during onboarding — OnboardingFlow
      // shows it explicitly when the user reaches the activation step.
      window.electronAPI?.hideWindow?.();
    }

    setIsLoading(false);
  }, [authLoaded, isControlPanel, isDictationPanel, isGracePeriodOnly, isSignedIn]);

  useEffect(() => {
    if (!isControlPanel || !authLoaded) return;
    // Fast path: a user who already finished onboarding never enters the compact flow.
    const completed = localStorage.getItem("onboardingCompleted") === "true";
    if (completed && !isOnboardingInProgress()) {
      void window.electronAPI?.setOnboardingWindowMode?.("restore");
    }
  }, [authLoaded, isControlPanel]);

  const settledControlPanelWindowMode = resolveSettledControlPanelWindowMode({
    isControlPanel,
    isLoading,
    isWaitingForPolicyStart,
    showOnboarding,
  });

  useEffect(() => {
    if (!settledControlPanelWindowMode) return;
    // The main process waits for this renderer decision before showing the
    // control panel, preventing a fresh install from flashing at 1200×800
    // before its route-appropriate window mode is applied.
    void window.electronAPI?.setOnboardingWindowMode?.(settledControlPanelWindowMode);
  }, [settledControlPanelWindowMode]);

  useEffect(() => {
    if (isLoading || isWaitingForPolicyStart) return;

    const onboardingCompleted = localStorage.getItem("onboardingCompleted") === "true";
    const normalAppVisible = onboardingCompleted && (!isControlPanel || !showOnboarding);
    // Main starts fail-closed. Only a renderer that has resolved the route and
    // actually committed the normal app may release global hotkeys and popup
    // surfaces; fresh installs and onboarding reloads keep them suppressed.
    void window.electronAPI?.setOnboardingActive?.(!normalAppVisible);
    if (normalAppVisible) window.electronAPI?.markMacAccessibilityFeaturesReady?.();
  }, [isControlPanel, isLoading, isWaitingForPolicyStart, showOnboarding]);

  const handleOnboardingComplete = () => {
    setShowOnboarding(false);
    localStorage.setItem("onboardingCompleted", "true");
  };

  // isLoading clears once the onboarding effect has run, which itself waits
  // for authLoaded — and authLoaded terminates even when the session cannot
  // resolve (guest/offline presents as signed out).
  if (isLoading || isWaitingForPolicyStart) {
    return <LoadingFallback />;
  }

  if (isControlPanel && requireSignIn && !isSignedIn) {
    // The device policy asks for an account, and OpenWhispr+ has no sign-in.
    return <LoadingFallback error message={t("common.managedPolicyConflict")} />;
  }

  if (isControlPanel && showOnboarding) {
    return (
      <Suspense fallback={<LoadingFallback />}>
        <OnboardingFlow onComplete={handleOnboardingComplete} />
        <BackgroundModelDownloadTray placement="onboarding" />
      </Suspense>
    );
  }

  return isControlPanel ? (
    <Suspense fallback={<LoadingFallback />}>
      <SettingsHost>
        {(settingsNavigation) => <ControlPanel settingsNavigation={settingsNavigation} />}
      </SettingsHost>
      <BackgroundModelDownloadTray />
    </Suspense>
  ) : (
    <App />
  );
}

function LoadingFallback({ message, error = false }) {
  const { t } = useTranslation();
  const fallbackMessage = message || t("common.loading");

  return (
    <div className="min-h-screen bg-surface-primary flex items-center justify-center">
      <div className="flex flex-col items-center gap-4 animate-[scale-in_300ms_ease-out]">
        <img
          src={appLogo}
          alt="OpenWhispr+"
          width={48}
          height={48}
          decoding="async"
          draggable={false}
          className="w-12 h-12 drop-shadow-[0_2px_8px_rgba(5,98,74,0.18)] dark:drop-shadow-[0_2px_12px_rgba(20,184,138,0.25)]"
        />
        {!error && (
          <div className="w-7 h-7 rounded-full border-[2.5px] border-transparent border-t-brand-solid animate-[spinner-rotate_0.8s_cubic-bezier(0.4,0,0.2,1)_infinite] motion-reduce:animate-none motion-reduce:border-t-text-secondary motion-reduce:opacity-50" />
        )}
        {fallbackMessage && (
          <p className="text-[13px] font-medium text-secondary dark:text-primary/60 tracking-[-0.01em]">
            {fallbackMessage}
          </p>
        )}
      </div>
    </div>
  );
}
