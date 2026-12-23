import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Cpu, Key } from "../icons";
import ReasoningModelSelector from "../ReasoningModelSelector";
import TranscriptionModelPicker, {
  type TranscriptionSelectionTarget,
} from "../TranscriptionModelPicker";
import { InferenceModeSelector, type InferenceModeOption } from "../ui/SettingsSection";
import { usePolicyModeOptions } from "../../hooks/usePolicy";
import {
  LLM_POLICY_PROVIDER_IDS,
  TRANSCRIPTION_POLICY_PROVIDER_IDS,
  defaultTranscriptionModel,
  useSettingsStore,
} from "../../stores/settingsStore";
import {
  localSpeechModelOf,
  type LanguageProfile,
  type LanguageProfileCleanup,
  type LanguageProfileTranscription,
} from "../../utils/languageProfiles";
import { modeSwitchPatch } from "../../utils/llmModeSwitch";

type OwnRoute = "local" | "providers";

const isOwnRoute = (mode: string): mode is OwnRoute => mode === "local" || mode === "providers";

// Read when saving, not when rendered: the pickers save a provider and its model in turn.
const storedProfile = (id: string): LanguageProfile | undefined =>
  useSettingsStore.getState().languageProfiles.find((profile) => profile.id === id);

/** A mode runs its own model on this computer or with the user's key, nowhere else. */
function OwnModelRoute({
  kind,
  route,
  onSelect,
}: {
  kind: "transcription" | "llm";
  route: OwnRoute;
  onSelect: (route: OwnRoute) => void;
}) {
  const { t } = useTranslation();
  const copy = kind === "llm" ? "settingsPage.aiModels.modes" : "settingsPage.transcription.modes";
  const { modes, effectiveMode, isModeAllowed } = usePolicyModeOptions<InferenceModeOption>(
    [
      {
        id: "local",
        label: t(`${copy}.local`),
        description: t(`${copy}.localDesc`),
        icon: <Cpu className="w-4 h-4" />,
      },
      {
        id: "providers",
        label: t(`${copy}.providers`),
        description: t(`${copy}.providersDesc`),
        icon: <Key className="w-4 h-4" />,
      },
    ],
    kind,
    route,
    {
      byokProviders: kind === "llm" ? LLM_POLICY_PROVIDER_IDS : TRANSCRIPTION_POLICY_PROVIDER_IDS,
    }
  );
  return (
    <InferenceModeSelector
      modes={modes}
      activeMode={effectiveMode}
      onSelect={(mode) => {
        if (isOwnRoute(mode) && mode !== route && isModeAllowed(mode)) onSelect(mode);
      }}
    />
  );
}

export function LanguageProfileTranscriptionModel({
  profileId,
  model,
  language,
}: {
  profileId: string;
  model: LanguageProfileTranscription;
  language: string;
}) {
  const save = useCallback(
    (patch: Partial<LanguageProfileTranscription>) => {
      const current = storedProfile(profileId)?.transcription;
      if (!current) return;
      useSettingsStore
        .getState()
        .updateLanguageProfile(profileId, { transcription: { ...current, ...patch } });
    },
    [profileId]
  );
  const target = useMemo<TranscriptionSelectionTarget>(
    () => ({
      readSelection: () => {
        const current = storedProfile(profileId)?.transcription;
        return { ...current, mode: current?.transcriptionMode };
      },
      switchCloudProvider: (cloudTranscriptionProvider) =>
        save({
          cloudTranscriptionProvider,
          cloudTranscriptionModel: defaultTranscriptionModel(
            cloudTranscriptionProvider,
            "dictation"
          ),
        }),
      language,
    }),
    [profileId, save, language]
  );
  const route = model.transcriptionMode;

  return (
    <div className="space-y-3">
      <OwnModelRoute
        kind="transcription"
        route={route}
        onSelect={(transcriptionMode) =>
          save({ transcriptionMode, useLocalWhisper: transcriptionMode === "local" })
        }
      />
      <TranscriptionModelPicker
        key={route}
        selectionTarget={target}
        selectedCloudProvider={model.cloudTranscriptionProvider}
        onCloudProviderSelect={(cloudTranscriptionProvider) => save({ cloudTranscriptionProvider })}
        selectedCloudModel={model.cloudTranscriptionModel}
        onCloudModelSelect={(cloudTranscriptionModel) => save({ cloudTranscriptionModel })}
        selectedLocalModel={localSpeechModelOf(model)}
        onLocalModelSelect={(id, provider) =>
          save(
            provider === "nvidia"
              ? { parakeetModel: id }
              : provider === "cohere"
                ? { cohereModel: id }
                : { whisperModel: id }
          )
        }
        selectedLocalProvider={model.localTranscriptionProvider}
        onLocalProviderSelect={(provider) =>
          save({
            localTranscriptionProvider:
              provider as LanguageProfileTranscription["localTranscriptionProvider"],
          })
        }
        useLocalWhisper={route === "local"}
        onModeChange={() => {}}
        mode={route === "local" ? "local" : "cloud"}
        cloudTranscriptionBaseUrl={model.cloudTranscriptionBaseUrl}
        setCloudTranscriptionBaseUrl={(cloudTranscriptionBaseUrl) =>
          save({ cloudTranscriptionBaseUrl })
        }
        variant="settings"
      />
    </div>
  );
}

export function LanguageProfileCleanupModel({
  profileId,
  model,
}: {
  profileId: string;
  model: LanguageProfileCleanup;
}) {
  // One key per endpoint owner: every custom cleanup endpoint uses the cleanup key.
  const customApiKey = useSettingsStore((settings) => settings.cleanupCustomApiKey);
  const setCustomApiKey = useSettingsStore((settings) => settings.setCleanupCustomApiKey);
  const save = (patch: Partial<LanguageProfileCleanup>) => {
    const current = storedProfile(profileId)?.cleanup;
    if (!current) return;
    useSettingsStore
      .getState()
      .updateLanguageProfile(profileId, { cleanup: { ...current, ...patch } });
  };
  const selectRoute = (cleanupMode: OwnRoute) => {
    const { provider, model: kept } = modeSwitchPatch(
      { provider: model.cleanupProvider, model: model.cleanupModel },
      cleanupMode
    );
    save({
      cleanupMode,
      ...(provider !== undefined ? { cleanupProvider: provider } : {}),
      ...(kept !== undefined ? { cleanupModel: kept } : {}),
    });
  };

  return (
    <div className="space-y-3">
      <OwnModelRoute kind="llm" route={model.cleanupMode} onSelect={selectRoute} />
      <ReasoningModelSelector
        key={model.cleanupMode}
        reasoningModel={model.cleanupModel}
        setReasoningModel={(cleanupModel) => save({ cleanupModel })}
        localReasoningProvider={model.cleanupProvider}
        setLocalReasoningProvider={(cleanupProvider) => save({ cleanupProvider })}
        cloudReasoningBaseUrl={model.cleanupCloudBaseUrl}
        setCloudReasoningBaseUrl={(cleanupCloudBaseUrl) => save({ cleanupCloudBaseUrl })}
        customReasoningApiKey={customApiKey}
        setCustomReasoningApiKey={setCustomApiKey}
        mode={model.cleanupMode === "local" ? "local" : "cloud"}
        scope="dictationCleanup"
        selectionScope={null}
      />
    </div>
  );
}
