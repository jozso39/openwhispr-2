import { DOCS_ORIGIN } from "../helpers/productHelpFallback.js";
import { GITHUB_REPO_URL } from "../helpers/projectLinks.js";

export { GITHUB_REPO_URL };
export const HELP_CENTER_URL = DOCS_ORIGIN;

/** What the bug report form on GitHub opens with. */
export interface BugReportDetails {
  appVersion?: string;
  os?: string;
}

const PLATFORM_NAMES: Record<string, string> = {
  darwin: "macOS",
  win32: "Windows",
  linux: "Linux",
};

export function describeOs(system: { platform: string; arch: string; osVersion: string }): string {
  return `${PLATFORM_NAMES[system.platform] ?? system.platform} ${system.osVersion} (${system.arch})`;
}

export async function collectBugReportDetails(): Promise<BugReportDetails> {
  const version = await window.electronAPI?.getAppVersion?.().catch(() => null);
  const system = window.electronAPI?.getSystemInfo?.();
  return { appVersion: version?.version, os: system ? describeOs(system) : undefined };
}

export function bugReportUrl({ appVersion, os }: BugReportDetails): string {
  const params = new URLSearchParams({ template: "bug_report.yml" });
  if (appVersion) params.set("version", appVersion);
  if (os) params.set("os", os);
  return `${GITHUB_REPO_URL}/issues/new?${params}`;
}

export const FEATURE_REQUEST_URL = `${GITHUB_REPO_URL}/issues/new?template=feature_request.yml`;
