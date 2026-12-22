import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import OnboardingShell, { OnboardingStepHeader } from "./onboarding/OnboardingShell";
import CompactPermissionsStep from "./onboarding/CompactPermissionsStep";
import ShortcutSetupStep from "./onboarding/ShortcutSetupStep";
import { LocalSetupStep, LocalSetupStepPlaceholder } from "./onboarding/LocalSetupStep";
import { planLocalSetup, proceedWithLocalSetup } from "./onboarding/localSetupFlow";
import { useLocalSetupSpace } from "./onboarding/useLocalSetupSpace";
import { AlertDialog } from "./ui/dialog";
import { useToast } from "./ui/useToast";
import { usePermissions } from "../hooks/usePermissions";
import { useClipboard } from "../hooks/useClipboard";
import { useScreenRecordingPermission } from "../hooks/useScreenRecordingPermission";
import { useSystemAudioPermission } from "../hooks/useSystemAudioPermission";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useHotkeyRegistration } from "../hooks/useHotkeyRegistration";
import { useHotkeyModeInfo } from "../hooks/useHotkeyModeInfo";
import { useRequiredLocalModels } from "../hooks/useRequiredLocalModels";
import { useComputerProfile } from "../hooks/useComputerProfile";
import { useRegistryVersion } from "../hooks/useRegistryVersion";
import { usePolicySnapshot } from "../hooks/usePolicy";
import { usePolicyStore } from "../stores/policyStore";
import { isAgentAllowed, isScreenContextAllowed } from "../stores/policyRules";
import { useSettingsStore } from "../stores/settingsStore";
import { type LocalSetupPlan } from "../config/localSetup";
import type { LocalSetupHandOff } from "./onboarding/useLocalSetupDownloads";
import {
  formatHotkeyLabel,
  getDefaultHotkey,
  parseHotkeyList,
  serializeHotkeyList,
} from "../utils/hotkeys";
import {
  getRecommendedDictationHotkeys,
  resolveOnboardingDictationHotkey,
} from "./onboarding/hotkeyPresentation";
import { getValidationMessage } from "../utils/hotkeyValidator";
import { getPlatform } from "../utils/platform";
import { ACCESSIBILITY_SKIPPED_KEY, areRequiredPermissionsMet } from "../utils/permissions";
import logger from "../utils/logger";
import {
  COMPACT_STEPS,
  getNextOnboardingStep,
  getOnboardingProgress,
  getOnboardingWindowMode,
  getPreviousOnboardingStep,
} from "./onboarding/flow";
import { useOnboardingSession } from "./onboarding/useOnboardingSession";
import { usePermissionGuide } from "./onboarding/usePermissionGuide";
import {
  requestMicrophoneForGuide,
  type GuidePermission,
} from "./onboarding/permissionGuideController";
import { discardPendingLocalSetup } from "./onboarding/pendingLocalModels";
import { ActivationModeSelector } from "./ui/ActivationModeSelector";
import LinuxPttSetupInfo from "./ui/LinuxPttSetupInfo";
import WaylandShortcutSetupInfo from "./ui/WaylandShortcutSetupInfo";
import { BIDI_VALUE_TOKEN, BidiInterpolatedText } from "./ui/BidiInterpolatedText";

interface OnboardingFlowProps {
  onComplete: () => void;
}

export default function OnboardingFlow({ onComplete }: OnboardingFlowProps) {
  const { t } = useTranslation();
  const platform = getPlatform();
  // Read as onboarding opens, so it has long landed by the local setup step.
  const computerProfile = useComputerProfile();
  const registryVersion = useRegistryVersion();
  const agentAllowed = usePolicyStore(isAgentAllowed);
  const screenContextAllowed = usePolicyStore(isScreenContextAllowed);
  const settings = useSettingsStore(
    useShallow((state) => ({
      dictationKey: state.dictationKey,
      activationMode: state.activationMode,
      voiceAgentScreenContext: state.voiceAgentScreenContext,
      setDictationKey: state.setDictationKey,
      setActivationMode: state.setActivationMode,
      setVoiceAgentScreenContext: state.setVoiceAgentScreenContext,
    }))
  );
  const {
    session,
    goTo,
    setDictationHotkeyConfirmed,
    setScreenContextRequested,
    setPermissionGuide,
    clearSession,
  } = useOnboardingSession();
  const { currentStepId } = session;

  const { dictationHotkeyConfirmed } = session.resume;
  const [dictationHotkey, setDictationHotkey] = useState(() =>
    resolveOnboardingDictationHotkey({
      platform,
      savedHotkey: parseHotkeyList(settings.dictationKey)[0] ?? "",
      platformDefault: getDefaultHotkey(),
      confirmed: dictationHotkeyConfirmed,
    })
  );
  // Seeded from main rather than getDefaultHotkey(): main already knows when the
  // platform default can't bind (GNOME/X11 reject modifier-only combos) and
  // registered a fallback instead — recommending the unregistrable default would
  // make every confirm of it fail.
  const [recommendedDictationHotkey, setRecommendedDictationHotkey] = useState(getDefaultHotkey);
  const [isFinishing, setIsFinishing] = useState(false);
  const { toast, dismiss } = useToast();
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  const fatalErrorToastRef = useRef<string | null>(null);
  // An error stays up until the next attempt replaces or clears it.
  const showFatalError = useCallback(
    (message: string | null) => {
      if (fatalErrorToastRef.current) dismissRef.current(fatalErrorToastRef.current);
      fatalErrorToastRef.current = message
        ? toast({ description: message, variant: "destructive", duration: 0 })
        : null;
    },
    [toast]
  );
  useEffect(() => () => showFatalError(null), [showFatalError]);
  const [permissionAlert, setPermissionAlert] = useState<{
    title: string;
    description: string;
  } | null>(null);
  const [, setAccessibilitySkipped] = useLocalStorage(ACCESSIBILITY_SKIPPED_KEY, false);

  useClipboard((dialog) =>
    setPermissionAlert({ title: dialog.title, description: dialog.description })
  );
  const systemAudio = useSystemAudioPermission();
  const {
    granted: screenRecordingGranted,
    needsRelaunch: screenRecordingNeedsRelaunch,
    loaded: screenRecordingLoaded,
    check: checkScreenRecording,
    request: requestScreenRecordingAccess,
  } = useScreenRecordingPermission();
  const {
    supportsPushToTalk,
    gnomeHoldReleaseKey,
    gnomeHoldInputAccessDenied,
    pushToTalkUnavailableReason,
    linuxInputAccessDenied,
    waylandXWaylandOnly,
    compositorBindCommand,
    loaded: hotkeyModeLoaded,
  } = useHotkeyModeInfo("onboarding", dictationHotkey);
  const { activationMode, setActivationMode } = settings;
  const screenContextEligible = agentAllowed && screenContextAllowed;

  // The setting turns on only once the permission is actually granted, so an
  // Enable click whose System Settings grant is abandoned can't leave screen
  // context armed to activate silently on some later grant. The latch lives in
  // the persisted session because macOS asks to quit and reopen the app after
  // the grant; it is cleared as soon as it is consumed.
  const screenContextRequested = session.screenContextRequested;

  const applyScreenContext = useCallback(() => {
    setScreenContextRequested(false);
    settings.setVoiceAgentScreenContext(true);
    // Keeps the dictation overlay out of its own screenshots.
    void window.electronAPI?.setScreenContextEnabled?.(true);
  }, [setScreenContextRequested, settings]);

  const enableScreenContext = useCallback(async () => {
    setScreenContextRequested(true);
    const granted = await requestScreenRecordingAccess();
    if (granted) applyScreenContext();
    return granted;
  }, [applyScreenContext, requestScreenRecordingAccess, setScreenContextRequested]);

  // macOS grants Screen Recording in System Settings, outside the app; the
  // permission hook re-checks on mount and window focus. When the grant lands,
  // complete the opt-in the Enable click started. A system grant alone must
  // not enable Screen Context without the user's explicit opt-in.
  useEffect(() => {
    if (!screenRecordingGranted || !screenContextEligible) return;
    if (screenContextRequested) {
      applyScreenContext();
    }
  }, [applyScreenContext, screenContextEligible, screenContextRequested, screenRecordingGranted]);

  const requiredModels = useRequiredLocalModels();
  // The local setup's picks; null until the computer read and the policy have
  // resolved (see planLocalSetup), and the step shows its empty frame meanwhile.
  const policy = usePolicySnapshot();
  const computedLocalSetupPlan = useMemo(
    () =>
      planLocalSetup({
        profile: computerProfile,
        policy,
        requiredModelIds: requiredModels.required,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the catalog changes in place; its version is the signal
    [computerProfile, policy, requiredModels.required, registryVersion]
  );
  // A policy refresh that is loading or failed must not take a built plan away:
  // the step would unmount and cancel its downloads. The last plan stands until a
  // resolved policy builds the next one.
  const [latchedLocalSetupPlan, setLatchedLocalSetupPlan] = useState<LocalSetupPlan | null>(null);
  if (computedLocalSetupPlan && computedLocalSetupPlan !== latchedLocalSetupPlan) {
    setLatchedLocalSetupPlan(computedLocalSetupPlan);
  }
  const localSetupPlan = computedLocalSetupPlan ?? latchedLocalSetupPlan;

  // Warms the free-space cache as the user reaches the local setup.
  useLocalSetupSpace(currentStepId === "local-setup");
  const compact = COMPACT_STEPS.has(currentStepId);
  const windowMode = getOnboardingWindowMode(currentStepId);
  const permissions = usePermissions((dialog) =>
    setPermissionAlert({ title: dialog.title, description: dialog.description })
  );
  const openSettings =
    (open: () => Promise<{ success: boolean; error?: string }>) => async (): Promise<void> => {
      const result = await open();
      if (!result.success) throw new Error(result.error);
    };
  const openMicrophoneSettings = openSettings(window.electronAPI.openMicrophoneSettings);
  const openAccessibilitySettings = openSettings(window.electronAPI.openAccessibilitySettings);
  const guideRows: GuidePermission[] = [
    {
      id: "microphone",
      request: async () => {
        const result = await requestMicrophoneForGuide({
          requestAccess: window.electronAPI.requestMicrophoneAccess,
          checkAccess: window.electronAPI.checkMicrophoneAccess,
          openSettings: openMicrophoneSettings,
        });
        permissions.setMicPermissionGranted(result.granted);
      },
      check: async () => {
        const result = await window.electronAPI.checkMicrophoneAccess();
        permissions.setMicPermissionGranted(result.granted);
        return result;
      },
      openSettings: openMicrophoneSettings,
    },
    {
      id: "accessibility",
      request: openAccessibilitySettings,
      check: async () => {
        const granted = await window.electronAPI.checkAccessibilityPermission(true);
        permissions.setAccessibilityPermissionGranted(granted);
        return { granted };
      },
      openSettings: openAccessibilitySettings,
    },
  ];
  if (systemAudio.mode === "native")
    guideRows.push({
      id: "system-audio",
      request: systemAudio.request,
      check: async () => {
        await systemAudio.check();
        return window.electronAPI.checkSystemAudioAccess();
      },
      verify: async () => {
        const result = await window.electronAPI.verifySystemAudioAccess();
        await systemAudio.check();
        return result;
      },
      openSettings: openSettings(window.electronAPI.openSystemAudioSettings),
    });
  if (screenContextEligible)
    guideRows.push({
      id: "screen-context",
      request: async () => {
        setScreenContextRequested(true);
        return requestScreenRecordingAccess();
      },
      onGranted: applyScreenContext,
      check: async () => {
        const result = await window.electronAPI.checkScreenRecordingAccess();
        await checkScreenRecording();
        return result;
      },
      openSettings: openSettings(window.electronAPI.openScreenRecordingSettings),
    });
  const guideReady = platform === "darwin" && systemAudio.loaded && screenRecordingLoaded;
  const supportsPermissionGuide = currentStepId === "permissions";
  const permissionGuide = usePermissionGuide({
    enabled: supportsPermissionGuide && guideReady,
    progress: session.permissionGuide,
    save: setPermissionGuide,
    // Dismissing the guide withdraws the Screen Context opt-in; enabling
    // another permission while it is still pending does not.
    dismissed: () => setScreenContextRequested(false),
    rows: guideRows,
  });

  useEffect(() => {
    if (!supportsPermissionGuide && session.permissionGuide) setPermissionGuide(null);
  }, [session.permissionGuide, setPermissionGuide, supportsPermissionGuide]);

  // New users default to hold-to-talk, but only where no mode was ever chosen
  // (the store's "tap" is a fallback) and once main has confirmed this desktop
  // supports it — the hook's placeholder says yes on every platform.
  useEffect(() => {
    if (currentStepId !== "dictation-hotkey" || !hotkeyModeLoaded) return;
    if (supportsPushToTalk && localStorage.getItem("activationMode") === null) {
      setActivationMode("push");
    }
  }, [currentStepId, hotkeyModeLoaded, setActivationMode, supportsPushToTalk]);

  // AppRouter releases this only after it has committed the normal app. Keeping
  // the gate active across this component's unmount prevents a one-frame flash
  // of the dictation pill or another normal-app overlay at completion/error.
  useEffect(() => {
    void window.electronAPI?.setOnboardingActive?.(true);
  }, []);

  useEffect(() => {
    void window.electronAPI?.setOnboardingWindowMode?.(windowMode);
  }, [windowMode]);

  useEffect(() => {
    if (platform === "darwin") {
      window.electronAPI?.markMacAccessibilityFeaturesReady?.();
    }
  }, [platform]);

  // Track main's actual registration: the platform default may be unregistrable
  // (GNOME gsettings and X11 reject modifier-only combos like Control+Super), in
  // which case main silently registered FALLBACK_HOTKEYS instead. Recommend and
  // teach the key that really works, not the one that always errors.
  useEffect(() => {
    let cancelled = false;
    void window.electronAPI
      ?.getEffectiveDefaultHotkey?.()
      .then((key) => {
        const effective = key && parseHotkeyList(key)[0];
        if (cancelled || !effective) return;
        setRecommendedDictationHotkey(effective);
        // finalizeOnboarding registers dictationHotkey again, so an unregistrable
        // renderer default has to be replaced here, not just in the recommendation.
        setDictationHotkey((current) => (current === getDefaultHotkey() ? effective : current));
      })
      .catch((error) =>
        logger.warn("Failed to read effective default hotkey", { error }, "onboarding")
      );
    const unsubscribe = window.electronAPI?.onHotkeyFallbackUsed?.((data) => {
      const fallback = parseHotkeyList(data?.fallback)[0];
      if (!fallback) return;
      setDictationHotkey(fallback);
      setRecommendedDictationHotkey(fallback);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const withExtraDictationHotkeys = useCallback(
    (primary: string) =>
      serializeHotkeyList([primary, ...parseHotkeyList(settings.dictationKey).slice(1)]),
    [settings.dictationKey]
  );

  const hotkeyErrorRef = useRef<string | null>(null);
  const { registerHotkey, isRegistering } = useHotkeyRegistration({
    onSuccess: (registered) => {
      const primary = parseHotkeyList(registered)[0] || registered;
      setDictationHotkey(primary);
      settings.setDictationKey(registered);
    },
    onError: (message) => {
      hotkeyErrorRef.current = message;
    },
    showSuccessToast: false,
    showErrorToast: false,
  });

  const validateDictationHotkey = useCallback(
    (value: string) => getValidationMessage(value, platform),
    [platform]
  );
  const confirmDictationHotkey = useCallback(
    async (value: string) => {
      // A key the OS cannot see released falls back to Tap rather than failing
      // the pick; the card below shows Hold disabled with the reason.
      if (activationMode === "push") {
        const info = await window.electronAPI?.getHotkeyModeInfo?.(value);
        if (info && !info.supportsPushToTalk) setActivationMode("tap");
      }
      hotkeyErrorRef.current = null;
      const registered = await registerHotkey(withExtraDictationHotkeys(value));
      return registered ? null : (hotkeyErrorRef.current ?? t("onboarding.rehaul.hotkey.inUse"));
    },
    [activationMode, registerHotkey, setActivationMode, t, withExtraDictationHotkeys]
  );

  const finalizeOnboarding = useCallback(
    // beforeComplete runs once nothing else can stop the finish, so its writes never
    // outlive a failed one.
    async (beforeComplete?: () => void) => {
      if (isFinishing) return;
      setIsFinishing(true);
      showFatalError(null);
      try {
        const registered = await registerHotkey(withExtraDictationHotkeys(dictationHotkey));
        if (!registered) {
          showFatalError(t("onboarding.hotkey.couldNotRegisterDescription"));
          return;
        }

        await window.electronAPI?.saveAllKeysToEnv?.();
        await window.electronAPI?.markBundleMigrated?.();
        await window.electronAPI?.setOnboardingWindowMode?.("restore");

        // An older build's pending pick never reaches the tray; the local route
        // remembers its own rows still downloading in beforeComplete.
        discardPendingLocalSetup();
        beforeComplete?.();

        clearSession();
        localStorage.setItem("onboardingCompleted", "true");
        onComplete();
      } catch (error) {
        logger.error("Failed to finish onboarding", { error }, "onboarding");
        showFatalError(t("common.unknownError"));
      } finally {
        setIsFinishing(false);
      }
    },
    [
      clearSession,
      dictationHotkey,
      isFinishing,
      onComplete,
      registerHotkey,
      showFatalError,
      t,
      withExtraDictationHotkeys,
    ]
  );

  // The local setup step owns its forward action: its Proceed finishes onboarding,
  // writing the settings for the switches the user left on as it does.
  const proceedLocalSetup = useCallback(
    async (handOff: () => LocalSetupHandOff) => {
      if (!localSetupPlan) return;
      await proceedWithLocalSetup(localSetupPlan, handOff, (beforeComplete) =>
        finalizeOnboarding(beforeComplete)
      );
    },
    [finalizeOnboarding, localSetupPlan]
  );

  const continueFromCurrentStep = useCallback(async () => {
    // An error from an earlier failed attempt must not outlive the retry.
    showFatalError(null);
    if (currentStepId === "permissions") {
      if (platform === "darwin" && !permissions.accessibilityPermissionGranted) {
        setAccessibilitySkipped(true);
      }
    } else if (currentStepId === "dictation-hotkey") {
      const registered = await registerHotkey(withExtraDictationHotkeys(dictationHotkey));
      if (!registered) {
        showFatalError(t("onboarding.hotkey.couldNotRegisterDescription"));
        return;
      }
      setDictationHotkeyConfirmed(true);
    }

    const next = getNextOnboardingStep(currentStepId);
    if (next) goTo(next);
  }, [
    currentStepId,
    dictationHotkey,
    goTo,
    permissions.accessibilityPermissionGranted,
    platform,
    registerHotkey,
    setAccessibilitySkipped,
    setDictationHotkeyConfirmed,
    showFatalError,
    t,
    withExtraDictationHotkeys,
  ]);

  const canContinue =
    currentStepId === "permissions"
      ? areRequiredPermissionsMet(permissions.micPermissionGranted)
      : dictationHotkeyConfirmed;

  const renderStep = () => {
    switch (currentStepId) {
      case "permissions":
        return (
          <CompactPermissionsStep
            permissions={permissions}
            guide={{ ...permissionGuide, ready: guideReady }}
            systemAudio={systemAudio}
            screenContext={
              screenContextEligible
                ? {
                    enabled: settings.voiceAgentScreenContext,
                    granted: screenRecordingGranted,
                    needsRelaunch: screenRecordingNeedsRelaunch,
                    request: enableScreenContext,
                  }
                : undefined
            }
            onContinue={() => void continueFromCurrentStep()}
          />
        );

      case "dictation-hotkey":
        return (
          <div className="flex h-full min-h-0 w-full flex-col pt-2">
            <OnboardingStepHeader
              title={t("onboarding.rehaul.dictationHotkey.title")}
              titleLines={[
                t("onboarding.rehaul.dictationHotkey.titleLineOne"),
                t("onboarding.rehaul.dictationHotkey.titleLineTwo"),
              ]}
              description={t("onboarding.rehaul.dictationHotkey.description")}
            />
            <ShortcutSetupStep
              value={dictationHotkey}
              initiallyConfirmed={dictationHotkeyConfirmed}
              onChange={(value) => {
                setDictationHotkey(value);
                setDictationHotkeyConfirmed(true);
              }}
              onClearSelection={() => {
                setDictationHotkey("");
                setDictationHotkeyConfirmed(false);
              }}
              recommended={getRecommendedDictationHotkeys(platform, recommendedDictationHotkey)}
              captureLabel={t("onboarding.rehaul.hotkey.capture")}
              recommendedLabel={t("common.recommended")}
              chooseAnotherLabel={t("onboarding.rehaul.hotkey.chooseAnother")}
              validate={validateDictationHotkey}
              onConfirm={confirmDictationHotkey}
            />
            <div className="mx-auto mt-8 w-full max-w-md rounded-2xl border border-[var(--onboarding-control-border)] bg-[var(--onboarding-surface)] px-4 py-3">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 text-start">
                  <p className="text-sm font-medium leading-5 text-[var(--onboarding-text-primary)]">
                    {t("onboarding.rehaul.dictationHotkey.activation")}
                  </p>
                  <p className="text-sm leading-5 text-[var(--onboarding-text-secondary)]">
                    {t(
                      activationMode === "push"
                        ? "onboarding.activation.holdDescription"
                        : "onboarding.activation.tapDescription"
                    )}
                  </p>
                </div>
                <ActivationModeSelector
                  variant="onboarding"
                  value={activationMode}
                  onChange={setActivationMode}
                  pushDisabledReason={pushToTalkUnavailableReason ?? undefined}
                />
              </div>
              {activationMode === "push" && gnomeHoldReleaseKey && (
                <p className="mt-2 text-start text-xs leading-[1.4] text-[var(--onboarding-text-secondary)]">
                  <BidiInterpolatedText
                    text={t("settingsPage.general.hotkey.gnomeHoldReleaseHint", {
                      key: BIDI_VALUE_TOKEN,
                    })}
                    value={formatHotkeyLabel(gnomeHoldReleaseKey)}
                  />
                </p>
              )}
              {/* Denied input access gets the setup box below instead. */}
              {pushToTalkUnavailableReason && !linuxInputAccessDenied && (
                <p className="mt-2 text-start text-xs leading-[1.4] text-[var(--onboarding-text-secondary)]">
                  {pushToTalkUnavailableReason}
                </p>
              )}
              {platform === "linux" && waylandXWaylandOnly && (
                <WaylandShortcutSetupInfo command={compositorBindCommand} />
              )}
              {platform === "linux" &&
                !waylandXWaylandOnly &&
                (activationMode === "push" || linuxInputAccessDenied) && (
                  <LinuxPttSetupInfo isAvailable={!linuxInputAccessDenied} />
                )}
              {activationMode === "push" && gnomeHoldInputAccessDenied && (
                <LinuxPttSetupInfo isAvailable={false} releaseOrder />
              )}
            </div>
          </div>
        );

      case "local-setup":
        return (
          <div className="h-full w-full pt-2">
            <OnboardingStepHeader
              title={t("onboarding.rehaul.localSetup.title")}
              wideTitle
              wideDescription
              description={
                <span className="mx-auto block max-w-md">
                  {t(
                    localSetupPlan?.organizationRunsText
                      ? "onboarding.rehaul.localSetup.subtitleOrganizationText"
                      : "onboarding.rehaul.localSetup.subtitle"
                  )}
                </span>
              }
            />
            {/* The computer and policy reads finish long before anyone gets
                here; until they do, the card's frame holds its place. A policy
                that couldn't be read says so (it is read again on focus). */}
            {localSetupPlan ? (
              <LocalSetupStep
                plan={localSetupPlan}
                onProceed={(handOff) => void proceedLocalSetup(handOff)}
              />
            ) : (
              <LocalSetupStepPlaceholder
                message={policy.status === "error" ? t("common.policyUnresolved") : undefined}
              />
            )}
          </div>
        );
    }
  };

  const previousStepId = compact ? null : getPreviousOnboardingStep(currentStepId);
  // Permissions and local setup own their forward action; the hotkey step withholds
  // Continue until a key is confirmed.
  const showsContinue = currentStepId === "dictation-hotkey" && canContinue;

  return (
    <>
      <OnboardingShell
        compact={compact}
        stepKey={currentStepId}
        onBack={previousStepId ? () => goTo(previousStepId) : undefined}
        // Back while Proceed finishes would leave a step that has already been
        // committed (local setup's downloads cancel as it unmounts).
        backDisabled={isFinishing}
        onContinue={showsContinue ? () => void continueFromCurrentStep() : undefined}
        continueLoading={isFinishing || isRegistering}
        progress={getOnboardingProgress(currentStepId)}
        // Label Back only when it is the sole footer action.
        showBackLabel={!showsContinue}
      >
        {renderStep()}
      </OnboardingShell>

      <AlertDialog
        open={permissionAlert !== null}
        onOpenChange={(open) => !open && setPermissionAlert(null)}
        title={permissionAlert?.title ?? ""}
        description={permissionAlert?.description}
        onOk={() => setPermissionAlert(null)}
      />
    </>
  );
}
