import { useTranslation } from "react-i18next";
import { useSettingsStore } from "../../stores/settingsStore";
import { isAgentAllowed } from "../../stores/policyRules";
import { usePolicyStore } from "../../stores/policyStore";
import { Toggle } from "../ui/toggle";
import { SettingsPanel, SettingsPanelRow, SettingsRow, SectionHeader } from "../ui/SettingsSection";
import PromptStudio from "../ui/PromptStudio";
import InferenceConfigEditor from "./InferenceConfigEditor";

export default function DictationAgentSettings() {
  const { t } = useTranslation();
  const useDictationAgent = useSettingsStore((s) => s.useDictationAgent);
  const setUseDictationAgent = useSettingsStore((s) => s.setUseDictationAgent);
  const agentAllowed = usePolicyStore(isAgentAllowed);

  return (
    <div className="space-y-4">
      <SettingsPanel>
        <SettingsPanelRow>
          <SettingsRow
            label={t("dictationAgent.enabled")}
            description={
              agentAllowed ? t("dictationAgent.enabledDescription") : t("common.managedByOrg")
            }
          >
            <Toggle
              ariaLabel={t("dictationAgent.enabled")}
              checked={useDictationAgent}
              onChange={setUseDictationAgent}
              disabled={!agentAllowed}
            />
          </SettingsRow>
        </SettingsPanelRow>
      </SettingsPanel>

      {useDictationAgent && <InferenceConfigEditor scope="dictationAgent" />}

      {useDictationAgent && (
        <div className="border-t border-default/70 pt-6">
          <SectionHeader
            title={t("dictationAgent.prompt.title")}
            description={t("dictationAgent.prompt.description")}
          />
          <PromptStudio kind="dictationAgent" />
        </div>
      )}
    </div>
  );
}
