import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { getProviderDisplayName } from "../../models/ModelRegistry";
import { registryData } from "../../models/registryData.js";
import type { mergePersonalLists } from "../../helpers/personalListMerge.js";
import { languageProfileName, useSettingsStore } from "../../stores/settingsStore";
import { formatHotkeyLabel } from "../../utils/hotkeys";
import {
  importedAddresses,
  importedCloudProviders,
  type SettingUse,
} from "../../utils/settingsImportSummary";
import type {
  SettingsFile,
  SettingsImportNotices,
  SettingsImportPlan,
} from "../../utils/settingsTransfer";
import { ConfirmDialog } from "../ui/dialog";
import { InfoBox } from "../ui/InfoBox";

export interface SettingsImportPreview {
  file: SettingsFile;
  plan: SettingsImportPlan;
  merge: ReturnType<typeof mergePersonalLists>;
  notices: SettingsImportNotices;
  /** The file keeps recordings or transcripts for less time than this computer does. */
  deletesOldRecordings: boolean;
}

const SPEECH_TABS = { dictation: "dictation", meeting: "noteRecording", upload: "upload" } as const;

const providerName = (id: string): string =>
  registryData.transcriptionProviders.find((provider) => provider.id === id)?.name ??
  getProviderDisplayName(id);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-primary">{title}</h3>
      <div className="space-y-1 text-xs text-secondary">{children}</div>
    </section>
  );
}

/** What an import leaves for the user to do. Also shown once more after the restart. */
export function SettingsImportNoticeList({
  missingModels,
  unusableHotkeys,
}: SettingsImportNotices) {
  const { t } = useTranslation();
  return (
    <>
      {missingModels.length > 0 && (
        <p>{t("settingsPage.transfer.missingModels", { models: missingModels.join(", ") })}</p>
      )}
      {unusableHotkeys.length > 0 && (
        <p>
          {t("settingsPage.transfer.unusableHotkeys", {
            hotkeys: unusableHotkeys.map(formatHotkeyLabel).join(", "),
          })}
        </p>
      )}
    </>
  );
}

function ImportDetails({ preview }: { preview: SettingsImportPreview }) {
  const { t, i18n } = useTranslation();
  const currentModes = useSettingsStore((state) => state.languageProfiles);
  const { file, merge, notices, deletesOldRecordings } = preview;
  const addresses = importedAddresses(file);
  const providers = importedCloudProviders(file).map(providerName);
  const names = (list: { name: string }[]) => list.map(({ name }) => name).join(", ");

  const describeUse = (use: SettingUse): string => {
    if ("speech" in use) return t(`settingsPage.speechToText.tabs.${SPEECH_TABS[use.speech]}`);
    if ("mode" in use)
      return t("settingsPage.transfer.usedByMode", { mode: languageProfileName(use.mode) });
    if ("provider" in use) return providerName(use.provider);
    return t(
      `settingsPage.llms.tabs.${use.llm === "dictationAgentVision" ? "dictationAgent" : use.llm}`
    );
  };
  const describeMerge = ({
    add,
    same,
    kept,
  }: {
    add: unknown[];
    same: unknown[];
    kept: unknown[];
  }) =>
    [
      t("settingsPage.transfer.counts", { added: add.length, present: same.length }),
      kept.length > 0 && t("settingsPage.transfer.conflicts", { kept: kept.length }),
    ]
      .filter(Boolean)
      .join(" · ");
  const needsAttention =
    notices.missingModels.length > 0 ||
    notices.unusableHotkeys.length > 0 ||
    file.unreadableEntries > 0 ||
    deletesOldRecordings;

  return (
    <div className="max-h-[55vh] space-y-4 overflow-y-auto pe-1">
      {addresses.length > 0 && (
        <InfoBox variant="warning" className="space-y-2 p-3">
          <Section title={t("settingsPage.transfer.addressesTitle")}>
            <p>{t("settingsPage.transfer.addressesDescription")}</p>
            <ul className="space-y-1.5">
              {addresses.map(({ address, uses }) => (
                <li key={address}>
                  <bdi dir="ltr" className="block break-all font-mono text-primary">
                    {address}
                  </bdi>
                  {[...new Set(uses.map(describeUse))].join(", ")}
                </li>
              ))}
            </ul>
          </Section>
        </InfoBox>
      )}
      {needsAttention && (
        <Section title={t("settingsPage.transfer.attentionTitle")}>
          <SettingsImportNoticeList {...notices} />
          {file.unreadableEntries > 0 && (
            <p>{t("settingsPage.transfer.unreadable", { number: file.unreadableEntries })}</p>
          )}
          {deletesOldRecordings && (
            <p className="text-red">{t("settingsPage.transfer.retention")}</p>
          )}
        </Section>
      )}
      {providers.length > 0 && (
        <Section title={t("settingsPage.transfer.providersTitle")}>
          <p>{providers.join(", ")}</p>
        </Section>
      )}
      <Section title={t("settingsPage.transfer.replacedTitle")}>
        <p>{t("settingsPage.transfer.replacedSettings")}</p>
        <p>
          {t("settingsPage.transfer.replacedModes", {
            current: currentModes.map(languageProfileName).join(", "),
            incoming: file.profiles.map(languageProfileName).join(", "),
          })}
        </p>
        {merge.actions.update.length > 0 && (
          <p>
            {t("settingsPage.transfer.replacedActions", { names: names(merge.actions.update) })}
          </p>
        )}
      </Section>
      <Section title={t("settingsPage.transfer.addedTitle")}>
        <p>{t("settingsPage.transfer.addedDescription")}</p>
        <ul>
          <li>
            {t("dictionary.tabDictionary")}: {describeMerge(merge.dictionary)}
          </li>
          <li>
            {t("dictionary.tabSnippets")}: {describeMerge(merge.snippets)}
          </li>
          <li>
            {t("settingsPage.transfer.actions")}: {describeMerge(merge.actions)}
          </li>
        </ul>
      </Section>
      <p className="text-xs text-secondary">{t("settingsPage.transfer.restart")}</p>
      {file.exportedAt && (
        <p className="text-xs text-tertiary">
          {t("settingsPage.transfer.source", {
            date: new Date(file.exportedAt).toLocaleString(i18n.language),
            version: file.appVersion,
          })}
        </p>
      )}
    </div>
  );
}

/** Asks before an import, naming what it replaces and where audio and text would go. */
export function SettingsImportDialog({
  preview,
  onClose,
  onConfirm,
}: {
  preview: SettingsImportPreview | null;
  onClose: () => void;
  onConfirm: (preview: SettingsImportPreview) => void;
}) {
  const { t } = useTranslation();
  return (
    <ConfirmDialog
      open={preview !== null}
      onOpenChange={(open) => !open && onClose()}
      title={t("settingsPage.transfer.confirmTitle")}
      confirmText={t("settingsPage.transfer.confirm")}
      onConfirm={() => onConfirm(preview)}
    >
      {preview && <ImportDetails preview={preview} />}
    </ConfirmDialog>
  );
}
