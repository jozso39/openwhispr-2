const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { createRoot } = require("react-dom/client");

const { createElement } = React;
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { findElement, installInteractiveDom } = require("../lib/interactiveDom");

const MOCKS = {
  "react-i18next": `
    const t = (key) => key;
    export const useTranslation = () => ({ t, i18n: { language: "en" } });
  `,
  "/stores/settingsStore": `
    export function useSettingsStore(selector) {
      return selector({
        isSignedIn: true,
        gcalAccounts: globalThis.__gcalAccounts ?? [],
        mcalAccounts: [],
        appleCalendarConnected: false,
      });
    }
  `,
  "/ui/dialog": `
    export const Dialog = ({ open, children }) => open ? children : null;
    export const DialogContent = ({ children }) => children;
    export const DialogHeader = DialogContent;
    export const DialogTitle = DialogContent;
    export const DialogDescription = DialogContent;
    export const DialogFooter = DialogContent;
    export const ConfirmDialog = ({ open }) => (open ? "CONFIRM REVOKE" : null);
  `,
  "/integrations/CalendarsPane": `
    import React from "react";
    export function CalendarsPane() { return React.createElement("div", null, "CALENDARS PANE"); }
  `,
  "/integrations/SkillsPane": `
    import React from "react";
    export function SkillsPane(props) {
      globalThis.__skillsPaneProps = props;
      const state = props.active ? " shown" : " hidden";
      return React.createElement("div", null, "SKILLS PANE " + props.title + state);
    }
  `,
  "/ui/select": `
    import React from "react";
    const Pass = ({ children }) => React.createElement("div", null, children);
    export const Select = Pass;
    export const SelectContent = Pass;
    export const SelectTrigger = Pass;
    export const SelectValue = () => null;
    export const SelectItem = ({ children }) => React.createElement("span", null, children);
  `,
  "/ui/button": `
    import React from "react";
    export function Button(props) { return React.createElement("button", props); }
  `,
  "/ui/useToast": `
    export const useToast = () => ({ toast() {} });
  `,
};

function click(element) {
  element.dispatchEvent({
    type: "click",
    bubbles: true,
    button: 0,
    defaultPrevented: false,
    cancelBubble: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.cancelBubble = true;
    },
  });
}

const nav = (container) => findElement(container, (node) => node.tagName === "NAV");
const navButton = (container, section) =>
  findElement(
    nav(container),
    (node) =>
      node.tagName === "BUTTON" &&
      node.textContent.trim().startsWith(`integrations.nav.sections.${section}`)
  );
// Icons render whitespace text nodes, so labels are compared trimmed.
const label = (node) => node.textContent.trim();
// Sections stay mounted once opened; only the open one is shown.
const shownText = (node) => {
  if (node.nodeType === 3) return node.textContent;
  if (node.nodeType === 1 && node.getAttribute("hidden") !== null) return "";
  return node.childNodes.map(shownText).join("");
};
// Focus checks compare as booleans: a failed assert would try to print the DOM.
const heading = (container, text) =>
  findElement(container, (node) => node.tagName === "H2" && label(node) === text);
const buttonWithText = (container, text) =>
  findElement(container, (node) => node.tagName === "BUTTON" && label(node) === text);

async function renderView(
  t,
  {
    isPaid = true,
    section = "calendars",
    statuses = {},
    gcalAccounts = [],
    connectorAccess = { isPaid, blockedByOrg: false, connectorsAllowed: true },
    skillsProps = {},
    updateMode = "user_choice",
  } = {}
) {
  let root = null;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  const openedUrls = [];
  installBrowserGlobals(t, {
    window: {
      electronAPI: {
        getPlatform: () => "darwin",
        getUpdateStatus: async () => ({ updateMode }),
        openExternal(url) {
          openedUrls.push(url);
        },
      },
    },
  });
  globalThis.__connectorStatuses = statuses;
  globalThis.__gcalAccounts = gcalAccounts;
  globalThis.__connectorAccess = connectorAccess;
  globalThis.__connectorsMounts = 0;
  t.after(() => {
    delete globalThis.__connectorStatuses;
    delete globalThis.__gcalAccounts;
    delete globalThis.__connectorAccess;
    delete globalThis.__connectorsMounts;
    delete globalThis.__skillsPaneProps;
  });
  const container = installInteractiveDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-integrations-view-test-",
    noExternal: ["react-i18next"],
    mockModules: MOCKS,
  });
  const { default: IntegrationsView } = await vite.ssrLoadModule(
    "/components/IntegrationsView.tsx"
  );
  const { usePolicyStore } = await vite.ssrLoadModule("/stores/policyStore.ts");
  usePolicyStore.setState({ status: "unmanaged" });
  const setPolicy = (state) => React.act(async () => usePolicyStore.setState(state));
  const managedPolicy = (overrides = {}) => ({
    features: { apiAccessEnabled: true },
    dataRetention: { cloudBackupAllowed: false },
    ...overrides,
  });
  const setApiAccess = (enabled) =>
    setPolicy({
      status: "managed",
      policy: managedPolicy({ features: { apiAccessEnabled: enabled } }),
    });
  const upgrades = { count: 0 };
  function Harness() {
    const [current, setCurrent] = React.useState(section);
    return createElement(IntegrationsView, {
      isPaid,
      onUpgrade: () => upgrades.count++,
      section: current,
      onSectionChange: setCurrent,
      ...skillsProps,
    });
  }
  root = createRoot(container);
  await React.act(async () => root.render(createElement(Harness)));
  return { container, upgrades, openedUrls, setApiAccess, setPolicy, managedPolicy };
}

test("the Skills pane learns when its section is shown", async (t) => {
  const { container } = await renderView(t, { section: "skills" });

  assert.match(shownText(container), /SKILLS PANE integrations\.nav\.sections\.skills shown/);

  await React.act(async () => click(navButton(container, "calendars")));

  // Still mounted, so a screen or draft in it survives the visit
  assert.match(container.textContent, /SKILLS PANE integrations\.nav\.sections\.skills hidden/);
});

test("an open-skill request opens the Skills section and that skill", async (t) => {
  const request = { id: 1, name: "meeting-prep" };
  const calls = { handled: 0, starts: [] };
  const { container } = await renderView(t, {
    section: "skills",
    skillsProps: {
      openSkillRequest: request,
      onOpenSkillRequestHandled: () => (calls.handled += 1),
      onStartSkillChat: (start) => calls.starts.push(start),
    },
  });

  assert.match(shownText(container), /SKILLS PANE integrations\.nav\.sections\.skills shown/);
  const props = globalThis.__skillsPaneProps;
  assert.equal(props.openSkillRequest, request);
  props.onOpenSkillRequestHandled();
  props.onStartSkillChat({ kind: "create" });
  assert.deepEqual(calls, { handled: 1, starts: [{ kind: "create" }] });
});

test("the nav lists every section and switches the pane it shows", async (t) => {
  const { container } = await renderView(t);

  const order = [];
  findElement(nav(container), (node) => {
    if (node.tagName === "BUTTON" && label(node).startsWith("integrations.nav.sections.")) {
      order.push(label(node).replace("integrations.nav.sections.", ""));
    }
    return false;
  });
  assert.deepEqual(order, ["calendars", "skills", "cli"]);
  assert.equal(navButton(container, "calendars").getAttribute("aria-current"), "page");
  assert.match(shownText(container), /CALENDARS PANE/);

  await React.act(async () => click(navButton(container, "cli")));

  assert.equal(navButton(container, "cli").getAttribute("aria-current"), "page");
  assert.equal(navButton(container, "calendars").getAttribute("aria-current"), null);
  assert.doesNotMatch(shownText(container), /CALENDARS PANE/);
  assert.match(shownText(container), /npm install -g @openwhispr\/cli/);
});

test("Calendars stays mounted from any section, so its listeners keep the nav count fresh", async (t) => {
  const { container } = await renderView(t, { section: "cli" });

  assert.match(container.textContent, /CALENDARS PANE/);
  assert.doesNotMatch(shownText(container), /CALENDARS PANE/);
});

test("the nav counts connected calendars, and shows no count without one", async (t) => {
  await t.test("connected", async (st) => {
    const { container } = await renderView(st, { gcalAccounts: [{ email: "a@example.com" }] });
    assert.equal(label(navButton(container, "calendars")), "integrations.nav.sections.calendars1");
  });
  await t.test("none", async (st) => {
    const { container } = await renderView(st);
    assert.equal(label(navButton(container, "calendars")), "integrations.nav.sections.calendars");
  });
});

test("the command line page covers local use only and opens its documentation", async (t) => {
  const { container, openedUrls } = await renderView(t, { section: "cli" });
  assert.match(shownText(container), /openwhispr --local notes list/);
  assert.doesNotMatch(shownText(container), /openwhispr auth login/);

  const pane = heading(container, "integrations.nav.sections.cli").parentNode.parentNode.parentNode;
  await React.act(async () => click(buttonWithText(pane, "integrations.readDocs")));
  assert.equal(openedUrls.at(-1), "https://docs.openwhispr.com/cli/install");
});
