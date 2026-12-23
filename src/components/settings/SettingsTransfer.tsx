import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMeetingRecordingStore } from "../../stores/meetingRecordingStore";
import { useSettingsStore } from "../../stores/settingsStore";
import { getPlatform } from "../../utils/platform";
import { importedLocalModels, shortensRetention } from "../../utils/settingsImportSummary";
import {
  buildSettingsFile,
  planSettingsImport,
  readSettingsFile,
  type SettingsFileError,
} from "../../utils/settingsTransfer";
import { mergePersonalLists } from "../../helpers/personalListMerge.js";
import { localModelName } from "../../models/localModelName";
import { useToast } from "../ui/useToast";
import { Button } from "../ui/button";
import { Download, Upload } from "../icons";
import { SettingsPanel, SettingsPanelRow, SettingsRow } from "../ui/SettingsSection";
import { SettingsImportDialog, type SettingsImportPreview } from "./SettingsImportDialog";

async function readPersonalLists() {
  const [dictionary, snippets, actions] = await Promise.all([
    window.electronAPI.getDictionary(),
    window.electronAPI.getSnippets(),
    window.electronAPI.getActions(),
  ]);
  return { dictionary, snippets, actions };
}

async function exportSettings() {
  const [lists, mainSettings, modelListUpdates, { version }] = await Promise.all([
    readPersonalLists(),
    window.electronAPI.getMainSettings(),
    window.electronAPI.getModelRegistryUpdates(),
    window.electronAPI.getAppVersion(),
  ]);
  const exportedAt = new Date().toISOString();
  const content = buildSettingsFile({
    ...lists,
    mainSettings,
    modelListUpdates,
    readStorage: (key) => localStorage.getItem(key),
    appVersion: version,
    exportedAt,
  });
  return window.electronAPI.exportSettingsFile(
    content,
    `OpenWhisprPlus-settings-${exportedAt.slice(0, 10)}.json`
  );
}

/** The ids of every local model on disk, or null when that can't be told. */
async function downloadedLocalModels(): Promise<Set<string> | null> {
  try {
    const [whisper, parakeet, llms] = await Promise.all([
      window.electronAPI.listWhisperModels(),
      window.electronAPI.listParakeetModels(),
      window.electronAPI.modelGetAll(),
    ]);
    return new Set([
      ...[...whisper.models, ...parakeet.models].flatMap((it) => (it.downloaded ? it.model : [])),
      ...llms.flatMap((it) => (it.isDownloaded ? it.id : [])),
    ]);
  } catch {
    return null;
  }
}

async function previewImport(
  content: string
): Promise<{ preview?: SettingsImportPreview; error?: SettingsFileError }> {
  const { file, error } = readSettingsFile(content);
  if (error) return { error };
  const [current, downloaded] = await Promise.all([readPersonalLists(), downloadedLocalModels()]);
  const { plan, unusableHotkeys } = planSettingsImport(file, getPlatform());
  return {
    preview: {
      file,
      plan,
      merge: mergePersonalLists(plan, current),
      deletesOldRecordings: shortensRetention(file, useSettingsStore.getState()),
      notices: {
        unusableHotkeys,
        missingModels: importedLocalModels(file)
          .filter((model) => downloaded && !downloaded.has(model))
          .map(localModelName),
      },
    },
  };
}

/** Settings → System: moves the settings to another computer, or back from a file. */
export function SettingsTransfer() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SettingsImportPreview | null>(null);
  const isRecording = useMeetingRecordingStore((state) => state.isRecording);

  const importRefused = (reason: string) =>
    toast({
      title: t("settingsPage.transfer.importFailed"),
      description: `${reason} ${t("settingsPage.transfer.unchanged")}`,
      variant: "destructive",
    });

  const handleExport = async () => {
    setBusy(true);
    try {
      const result = await exportSettings();
      if (result.canceled) return;
      if (!result.success) throw new Error(result.error);
      toast({
        title: t("settingsPage.transfer.exported"),
        description: t("settingsPage.transfer.exportedDescription"),
        variant: "success",
      });
    } catch {
      toast({ title: t("settingsPage.transfer.exportFailed"), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenFile = async () => {
    setBusy(true);
    try {
      const opened = await window.electronAPI.openSettingsFile();
      if (opened.canceled) return;
      if (!opened.success) throw new Error(opened.error);
      const result = await previewImport(opened.content);
      if (result.error) {
        const fields = result.error.code === "invalid" ? result.error.fields.join(", ") : "";
        importRefused(t(`settingsPage.transfer.errors.${result.error.code}`, { fields }));
      } else setPreview(result.preview);
    } catch {
      importRefused(t("settingsPage.transfer.errors.unreadable"));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async ({ plan, notices }: SettingsImportPreview) => {
    // One can have started since the file was opened, and the restart would cut it off.
    if (useMeetingRecordingStore.getState().isRecording) {
      importRefused(t("settingsPage.transfer.recording"));
      return;
    }
    const staged = await window.electronAPI.stageSettingsImport(plan, notices);
    if (staged.success) await window.electronAPI.relaunchApp();
    else importRefused(t("settingsPage.transfer.errors.notSaved"));
  };

  return (
    <SettingsPanel>
      <SettingsPanelRow>
        <SettingsRow
          label={t("settingsPage.transfer.title")}
          description={
            isRecording
              ? t("settingsPage.transfer.recording")
              : t("settingsPage.transfer.description")
          }
        >
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleExport} disabled={busy}>
              <Upload className="me-1.5 h-3.5 w-3.5" />
              {t("settingsPage.transfer.export")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenFile}
              disabled={busy || isRecording}
            >
              <Download className="me-1.5 h-3.5 w-3.5" />
              {t("settingsPage.transfer.import")}
            </Button>
          </div>
        </SettingsRow>
      </SettingsPanelRow>
      <SettingsImportDialog
        preview={preview}
        onClose={() => setPreview(null)}
        onConfirm={handleImport}
      />
    </SettingsPanel>
  );
}
