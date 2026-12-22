import { useEffect, useId, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  FEATURE_REQUEST_URL,
  HELP_CENTER_URL,
  bugReportUrl,
  collectBugReportDetails,
  type BugReportDetails,
} from "../../lib/support";
import { openExternalLink } from "../../utils/externalLinks";
import logger from "../../utils/logger";
import { ExternalLink } from "../icons";
import { Button } from "../ui/button";
import { SectionHeader, SettingsPanel, SettingsPanelRow } from "../ui/SettingsSection";

function LinkRow({
  title,
  description,
  action,
  url,
}: {
  title: string;
  description: string;
  action: string;
  url: string;
}): ReactElement {
  const titleId = useId();
  return (
    <SettingsPanelRow className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p id={titleId} dir="auto" className="text-xs font-medium text-primary">
          {title}
        </p>
        <p dir="auto" className="text-xs text-secondary/80 mt-0.5 leading-relaxed">
          {description}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        aria-describedby={titleId}
        onClick={() => openExternalLink(url)}
      >
        <ExternalLink className="size-3.5" />
        {action}
      </Button>
    </SettingsPanelRow>
  );
}

export default function HelpSection(): ReactElement {
  const { t } = useTranslation();
  const [details, setDetails] = useState<BugReportDetails>({});

  useEffect(() => {
    collectBugReportDetails()
      .then(setDetails)
      .catch((error) => logger.warn("Failed to read bug report details", { error }, "support"));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <SectionHeader
          title={t("settingsModal.sections.help.label")}
          description={t("settingsModal.sections.help.description")}
        />
        <SettingsPanel>
          <LinkRow
            title={t("help.helpCenter.title")}
            description={t("help.helpCenter.description")}
            action={t("help.open")}
            url={HELP_CENTER_URL}
          />
        </SettingsPanel>
      </div>

      <div>
        <SectionHeader title={t("help.feedback.title")} />
        <SettingsPanel>
          <LinkRow
            title={t("help.feedback.problem.title")}
            description={t("help.feedback.problem.description")}
            action={t("help.feedback.action")}
            url={bugReportUrl(details)}
          />
          <LinkRow
            title={t("help.feedback.idea.title")}
            description={t("help.feedback.idea.description")}
            action={t("help.feedback.action")}
            url={FEATURE_REQUEST_URL}
          />
        </SettingsPanel>
      </div>
    </div>
  );
}
