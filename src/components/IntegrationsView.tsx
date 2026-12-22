import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { useSettingsStore } from "../stores/settingsStore";
import { useApiAccessRestriction } from "../hooks/usePolicy";
import { IntegrationsNav } from "./integrations/IntegrationsNav";
import { CalendarsPane } from "./integrations/CalendarsPane";
import { SkillsPane } from "./integrations/SkillsPane";
import { CliPane } from "./integrations/CliPane";
import type { SkillChatStart, SkillOpenRequest } from "../types/skills";
import {
  INTEGRATIONS_SECTIONS,
  type IntegrationsSection,
} from "./integrations/integrationsSections";

interface IntegrationsViewProps {
  section: IntegrationsSection;
  onSectionChange: (section: IntegrationsSection) => void;
  /** Absent where the assistant isn't allowed: the Skills page then offers no chat. */
  onStartSkillChat?: (start: SkillChatStart) => void;
  openSkillRequest?: SkillOpenRequest | null;
  onOpenSkillRequestHandled?: () => void;
}

export default function IntegrationsView({
  section,
  onSectionChange,
  onStartSkillChat,
  openSkillRequest,
  onOpenSkillRequestHandled,
}: IntegrationsViewProps): ReactElement {
  const { t } = useTranslation();
  const isMac = window.electronAPI?.getPlatform?.() === "darwin";
  const apiRestriction = useApiAccessRestriction();
  const connectedCalendars = useSettingsStore(
    (state) =>
      [
        state.gcalAccounts.length > 0,
        state.mcalAccounts.length > 0,
        isMac && state.appleCalendarConnected,
      ].filter(Boolean).length
  );
  // A section stays mounted once opened, so a connect or dialog in it survives
  // a visit to another section. Calendars always mounts: its connection
  // listeners keep the nav's count fresh, as when Integrations was one page.
  const [mounted, setMounted] = useState<ReadonlySet<IntegrationsSection>>(
    () => new Set<IntegrationsSection>(["calendars", section])
  );
  if (!mounted.has(section)) setMounted(new Set(mounted).add(section));
  const scroller = useRef<HTMLDivElement>(null);
  const paneElements = useRef<Partial<Record<IntegrationsSection, HTMLDivElement | null>>>({});

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [section]);

  const titleOf = (id: IntegrationsSection): string => t(`integrations.nav.sections.${id}`);

  const panes: Record<IntegrationsSection, ReactNode> = {
    skills: (
      <SkillsPane
        title={titleOf("skills")}
        active={section === "skills"}
        onStartSkillChat={onStartSkillChat}
        openSkillRequest={openSkillRequest}
        onOpenSkillRequestHandled={onOpenSkillRequestHandled}
      />
    ),
    calendars: <CalendarsPane title={titleOf("calendars")} />,
    cli: (
      <CliPane title={titleOf("cli")} active={section === "cli"} apiRestriction={apiRestriction} />
    ),
  };

  return (
    <div className="@container flex h-full min-h-0">
      <IntegrationsNav
        active={section}
        connectedCounts={{ calendars: connectedCalendars }}
        onSelect={onSectionChange}
        className="@max-2xl:hidden"
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Outside the scroller, so it stays in view and keeps focus after a pick. */}
        <div className="px-5 pt-6 pb-2 @2xl:hidden">
          <Select
            value={section}
            onValueChange={(value) => onSectionChange(value as IntegrationsSection)}
          >
            <SelectTrigger
              className="h-8 w-full text-xs rounded-lg"
              aria-label={t("integrations.nav.label")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INTEGRATIONS_SECTIONS.map((id) => (
                <SelectItem key={id} value={id}>
                  {titleOf(id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div ref={scroller} className="flex-1 min-h-0 overflow-y-auto px-8 pt-6 pb-6 @max-2xl:px-5">
          <div className="max-w-[760px]">
            {INTEGRATIONS_SECTIONS.filter((id) => mounted.has(id)).map((id) => (
              <div
                key={id}
                ref={(element) => {
                  paneElements.current[id] = element;
                }}
                hidden={id !== section}
              >
                {panes[id]}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
