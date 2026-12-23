import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useCredentialDraft } from "../../hooks/useCredentialDraft";
import { useHotkeyCommit } from "../../hooks/useHotkeyCommit";
import { useHotkeyModeInfo } from "../../hooks/useHotkeyModeInfo";
import {
  languageProfileHotkeySlot,
  useHotkeySlotValidation,
} from "../../hooks/useHotkeySlotValidation";
import type { ConfirmDialogState } from "../../hooks/useDialogs";
import { getDefaultPromptText } from "../../config/prompts";
import {
  getLanguageProfileSettings,
  languageProfileName,
  useSettingsStore,
} from "../../stores/settingsStore";
import { formatHotkeyListLabel } from "../../utils/hotkeys";
import { LANGUAGE_OPTIONS } from "../../utils/languageSupport";
import {
  hasOwnCleanupModel,
  hasOwnTranscriptionModel,
  nextLanguageProfileNumber,
  seedCleanup,
  seedTranscription,
  type LanguageProfile,
} from "../../utils/languageProfiles";
import { ChevronDown, Plus, Trash2 } from "../icons";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { HotkeyListInput } from "../ui/HotkeyListInput";
import { InfoBox } from "../ui/InfoBox";
import { Input } from "../ui/input";
import LanguageSelector from "../ui/LanguageSelector";
import { SectionHeader, SettingsPanel, SettingsPanelRow, SettingsRow } from "../ui/SettingsSection";
import { Textarea } from "../ui/textarea";
import { Toggle } from "../ui/toggle";
import {
  LanguageProfileCleanupModel,
  LanguageProfileTranscriptionModel,
} from "./LanguageProfileModels";

const languageLabel = (code: string): string =>
  LANGUAGE_OPTIONS.find((option) => option.value === code)?.label ?? code;

interface HotkeyField {
  value: string;
  onChange: (hotkeys: string) => Promise<boolean>;
  validate: (hotkey: string) => string | null;
  disabled: boolean;
}

function ModeHotkeyInput({ label, field }: { label: string; field: HotkeyField }) {
  return (
    <HotkeyListInput
      ariaLabel={label}
      value={field.value}
      onChange={field.onChange}
      onClear={() => field.onChange("")}
      validate={field.validate}
      disabled={field.disabled}
    />
  );
}

/** The mode's cleanup prompt; empty follows the one in Settings. */
function ModePrompt({ mode }: { mode: LanguageProfile }) {
  const { t, i18n } = useTranslation();
  const updateMode = useSettingsStore((settings) => settings.updateLanguageProfile);
  const settingsPrompt = useSettingsStore((settings) => settings.customPrompts.cleanup);
  const settingsLanguage = useSettingsStore((settings) => settings.preferredLanguage);
  const cleanupRuns =
    useSettingsStore((settings) => settings.useCleanupModel) || hasOwnCleanupModel(mode);
  // Typed text is saved on leaving the field: every save reaches the pill's window.
  const draft = useCredentialDraft();
  const save = (cleanupPrompt: string) => updateMode(mode.id, { cleanupPrompt });
  const text = draft.value("prompt", mode.cleanupPrompt);
  const startingText =
    settingsPrompt ||
    getDefaultPromptText("cleanup", i18n.language, mode.language ?? settingsLanguage);

  return (
    <SettingsPanelRow className="space-y-3">
      <SettingsRow
        label={t("languageProfiles.prompt.label")}
        description={t("languageProfiles.prompt.description")}
      >
        <Toggle
          checked={Boolean(mode.cleanupPrompt)}
          onChange={(own) => save(own ? startingText : "")}
          ariaLabel={t("languageProfiles.prompt.label")}
        />
      </SettingsRow>
      {mode.cleanupPrompt && (
        <>
          <Textarea
            dir="auto"
            rows={10}
            className="font-mono text-xs leading-relaxed"
            aria-label={t("languageProfiles.prompt.label")}
            value={text}
            onChange={(event) => draft.change("prompt", event.target.value, save)}
            onBlur={draft.save}
          />
          {!cleanupRuns && (
            <InfoBox variant="warning" className="p-3">
              <p className="text-xs text-primary">{t("languageProfiles.prompt.cleanupOff")}</p>
            </InfoBox>
          )}
        </>
      )}
    </SettingsPanelRow>
  );
}

/** The mode's own speech and cleanup models; off, each follows Settings. */
function ModeModels({ mode }: { mode: LanguageProfile }) {
  const { t } = useTranslation();
  const updateMode = useSettingsStore((settings) => settings.updateLanguageProfile);
  const settingsLanguage = useSettingsStore((settings) => settings.preferredLanguage);
  const noModelYet = (
    <InfoBox variant="warning" className="p-3">
      <p className="text-xs text-primary">{t("languageProfiles.noModelYet")}</p>
    </InfoBox>
  );

  return (
    <>
      <SettingsPanelRow className="space-y-3">
        <SettingsRow
          label={t("languageProfiles.speechModel.label")}
          description={t("languageProfiles.speechModel.description")}
        >
          <Toggle
            checked={mode.transcription !== null}
            onChange={(own) =>
              updateMode(mode.id, {
                transcription: own ? seedTranscription(useSettingsStore.getState()) : null,
              })
            }
            ariaLabel={t("languageProfiles.speechModel.label")}
          />
        </SettingsRow>
        {mode.transcription && !hasOwnTranscriptionModel(mode) && noModelYet}
        {mode.transcription && (
          <LanguageProfileTranscriptionModel
            profileId={mode.id}
            model={mode.transcription}
            language={mode.language ?? settingsLanguage}
          />
        )}
      </SettingsPanelRow>
      <SettingsPanelRow className="space-y-3">
        <SettingsRow
          label={t("languageProfiles.cleanupModel.label")}
          description={t("languageProfiles.cleanupModel.description")}
        >
          <Toggle
            checked={mode.cleanup !== null}
            onChange={(own) =>
              updateMode(mode.id, {
                cleanup: own ? seedCleanup(useSettingsStore.getState()) : null,
              })
            }
            ariaLabel={t("languageProfiles.cleanupModel.label")}
          />
        </SettingsRow>
        {mode.cleanup && !hasOwnCleanupModel(mode) && noModelYet}
        {mode.cleanup && <LanguageProfileCleanupModel profileId={mode.id} model={mode.cleanup} />}
      </SettingsPanelRow>
    </>
  );
}

function ModeEditor({
  mode,
  hotkey,
  onDelete,
}: {
  mode: LanguageProfile;
  hotkey: HotkeyField;
  /** Absent for the only mode there is. */
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const updateMode = useSettingsStore((settings) => settings.updateLanguageProfile);
  const settingsLanguage = useSettingsStore((settings) => settings.preferredLanguage);
  const draft = useCredentialDraft();
  const saveName = (name: string) => updateMode(mode.id, { name: name.trim() });
  const nameId = `mode-name-${mode.id}`;
  const languages = [
    {
      value: "",
      label: t("languageProfiles.language.sameAsSettings", {
        language: languageLabel(settingsLanguage),
      }),
      flag: "⚙️",
    },
    ...LANGUAGE_OPTIONS,
  ];

  return (
    <div className="divide-y divide-default/60 border-t border-default/60 dark:divide-default/50 dark:border-default/50">
      <SettingsPanelRow>
        <SettingsRow label={t("languageProfiles.name")} htmlFor={nameId}>
          <Input
            id={nameId}
            dir="auto"
            maxLength={40}
            className="h-7 w-56 text-xs"
            value={draft.value("name", mode.name)}
            placeholder={languageProfileName({ ...mode, name: "" })}
            onChange={(event) => draft.change("name", event.target.value, saveName)}
            onBlur={draft.save}
          />
        </SettingsRow>
      </SettingsPanelRow>
      <SettingsPanelRow>
        <SettingsRow
          label={t("languageProfiles.language.label")}
          description={t("languageProfiles.language.description")}
        >
          <LanguageSelector
            className="w-56"
            ariaLabel={t("languageProfiles.language.label")}
            options={languages}
            value={mode.language ?? ""}
            onChange={(language) => updateMode(mode.id, { language: language || null })}
          />
        </SettingsRow>
      </SettingsPanelRow>
      <SettingsPanelRow className="space-y-3">
        <SettingsRow
          label={t("languageProfiles.hotkey.label")}
          description={t("languageProfiles.hotkey.description")}
        >
          {null}
        </SettingsRow>
        <ModeHotkeyInput label={t("languageProfiles.hotkey.label")} field={hotkey} />
      </SettingsPanelRow>
      <ModePrompt mode={mode} />
      <ModeModels mode={mode} />
      {onDelete && (
        <SettingsPanelRow className="flex justify-end">
          <Button variant="outline-flat" size="sm" className="text-red" onClick={onDelete}>
            <Trash2 className="me-1.5 h-3.5 w-3.5" />
            {t("languageProfiles.delete.action")}
          </Button>
        </SettingsPanelRow>
      )}
    </div>
  );
}

interface Props {
  showAlertDialog: (options: { title: string; description?: string }) => void;
  showConfirmDialog: (options: Omit<ConfirmDialogState, "open">) => void;
}

/** The Modes page: dictation set-ups for a language or a purpose ("language profiles" in code). */
export default function ModesSection({ showAlertDialog, showConfirmDialog }: Props) {
  const { t } = useTranslation();
  const {
    modes,
    activeId,
    cycleKey,
    dictationKey,
    addMode,
    removeMode,
    setActiveMode,
    setCycleKey,
    setModeHotkey,
  } = useSettingsStore(
    useShallow((settings) => ({
      modes: settings.languageProfiles,
      activeId: settings.activeLanguageProfileId,
      cycleKey: settings.languageProfileCycleKey,
      dictationKey: settings.dictationKey,
      addMode: settings.addLanguageProfile,
      removeMode: settings.removeLanguageProfile,
      setActiveMode: settings.setActiveLanguageProfile,
      setCycleKey: settings.setLanguageProfileCycleKey,
      setModeHotkey: settings.setLanguageProfileHotkey,
    }))
  );
  const [openId, setOpenId] = useState<string | null>(null);
  const { isUsingNativeShortcut } = useHotkeyModeInfo("settings", dictationKey);
  const { commitHotkey, isCommitting } = useHotkeyCommit(showAlertDialog);
  const validateSlot = useHotkeySlotValidation();
  const hotkeysDisabled = isCommitting || isUsingNativeShortcut;

  const add = () => {
    const nameFor = (number: number) => t("languageProfiles.numberedName", { number });
    setOpenId(addMode({ name: nameFor(nextLanguageProfileNumber(modes, nameFor)) }));
  };

  const confirmDelete = (mode: LanguageProfile) =>
    showConfirmDialog({
      title: t("languageProfiles.delete.title", { mode: languageProfileName(mode) }),
      description: t("languageProfiles.delete.description"),
      confirmText: t("languageProfiles.delete.action"),
      variant: "destructive",
      onConfirm: async () => {
        const result = await removeMode(mode.id);
        if (result.success) return;
        showAlertDialog({
          title: t("languageProfiles.delete.failed"),
          description: result.message,
        });
      },
    });

  return (
    <div className="space-y-6">
      <div>
        <SectionHeader
          title={t("languageProfiles.title")}
          description={t("languageProfiles.description")}
        />
        <SettingsPanel>
          {modes.map((mode) => {
            const isActive = mode.id === activeId;
            const isOpen = mode.id === openId;
            const name = languageProfileName(mode);
            return (
              <div key={mode.id} data-mode-id={mode.id}>
                <SettingsPanelRow className="flex items-center gap-3">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenId(isOpen ? null : mode.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 rounded text-start outline-none focus-visible:ring-2 focus-visible:ring-focus/30"
                  >
                    <ChevronDown
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 text-secondary transition-transform",
                        !isOpen && "-rotate-90 rtl:rotate-90"
                      )}
                    />
                    <span className="min-w-0">
                      <span dir="auto" className="block truncate text-xs font-medium text-primary">
                        {name}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-secondary/80">
                        {[
                          languageLabel(getLanguageProfileSettings(mode).preferredLanguage),
                          mode.hotkey && formatHotkeyListLabel(mode.hotkey),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  </button>
                  {isActive ? (
                    <span className="shrink-0 rounded-sm bg-brand-solid/10 px-1.5 py-px text-xs font-medium text-brand-solid dark:bg-brand-solid/15">
                      {t("common.active")}
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 px-2 text-xs"
                      aria-label={t("languageProfiles.activateNamed", { mode: name })}
                      onClick={() => setActiveMode(mode.id)}
                    >
                      {t("languageProfiles.activate")}
                    </Button>
                  )}
                </SettingsPanelRow>
                {isOpen && (
                  <ModeEditor
                    mode={mode}
                    hotkey={{
                      value: mode.hotkey,
                      onChange: (hotkeys) =>
                        commitHotkey((key) => setModeHotkey(mode.id, key), hotkeys),
                      validate: validateSlot(languageProfileHotkeySlot(mode.id)),
                      disabled: hotkeysDisabled,
                    }}
                    onDelete={modes.length > 1 ? () => confirmDelete(mode) : undefined}
                  />
                )}
              </div>
            );
          })}
        </SettingsPanel>
        <Button variant="outline" size="sm" className="mt-3" onClick={add}>
          <Plus className="me-1.5 h-3.5 w-3.5" />
          {t("languageProfiles.add")}
        </Button>
      </div>

      <div>
        <SectionHeader
          title={t("languageProfiles.cycleHotkey.title")}
          description={t("languageProfiles.cycleHotkey.description")}
          note={isUsingNativeShortcut ? t("hotkey.errors.modeHotkeyUnsupported") : undefined}
        />
        <SettingsPanel>
          <SettingsPanelRow>
            <ModeHotkeyInput
              label={t("languageProfiles.cycleHotkey.title")}
              field={{
                value: cycleKey,
                onChange: (hotkeys) => commitHotkey(setCycleKey, hotkeys),
                validate: validateSlot("languageProfileCycle"),
                disabled: hotkeysDisabled,
              }}
            />
          </SettingsPanelRow>
        </SettingsPanel>
      </div>
    </div>
  );
}
