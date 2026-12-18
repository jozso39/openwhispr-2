const test = require("node:test");
const assert = require("node:assert/strict");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { createRendererServer, installBrowserGlobals } = require("../lib/rendererTestHarness");
const { installInteractiveDom, findElement } = require("../lib/interactiveDom");

// i18n is not initialized, so labels render as raw keys or their default values.

const action = (overrides) => ({
  id: 1,
  client_id: "client",
  kind: "action",
  name: "Action",
  description: "",
  prompt: "Do it.",
  sections: null,
  output: "chat",
  icon: "sparkles",
  is_builtin: 0,
  sort_order: 0,
  translation_key: null,
  ...overrides,
});

const FOLLOW_UP = action({
  id: 2,
  client_id: "notes.actions.builtin.followUpEmail",
  name: "Follow-up email",
  translation_key: "notes.actions.builtin.followUpEmail",
});
const SHORTEN = action({
  id: 3,
  client_id: "shorten",
  name: "Make notes shorter",
  output: "summary",
  is_builtin: 1,
  translation_key: "notes.actions.builtin.shorten",
});

async function load(t, path, initialStorage) {
  installBrowserGlobals(t, { initialStorage });
  const vite = await createRendererServer(t, { cachePrefix: "openwhispr-note-action-chips-" });
  return (await vite.ssrLoadModule(path)).default;
}

// Every element a component returned when rendered inside a harness, without mounting it.
function renderTree(Component, props) {
  let tree = null;
  function Harness() {
    tree = Component(props);
    return null;
  }
  renderToStaticMarkup(React.createElement(Harness));
  return tree;
}

function collect(node, out = []) {
  if (node === null || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
    return out;
  }
  if (!node.props) return out;
  out.push(node);
  collect(node.props.children, out);
  return out;
}

const ACTIONS = [
  FOLLOW_UP,
  action({ id: 4, client_id: "todos", name: "Create to-dos" }),
  SHORTEN,
  action({
    id: 7,
    client_id: "lengthen",
    name: "Make notes longer",
    output: "summary",
    is_builtin: 1,
    translation_key: "notes.actions.builtin.lengthen",
  }),
  action({ id: 5, client_id: "tldr", name: "Write TL;DR", output: "chat" }),
  action({ id: 6, client_id: "outline", name: "Create outline" }),
];

test("the centered chat omits Make notes longer without backfilling, preserving click and busy state", async (t) => {
  const ActionChips = await load(t, "/components/notes/ActionChips.tsx");
  const ran = [];
  const props = {
    actions: ACTIONS,
    canRun: (a) => a.output === "chat",
    onRunAction: (a) => ran.push(a.name),
    onManageActions: () => ran.push("manage"),
  };
  const tree = collect(renderTree(ActionChips, props));

  const chips = tree.filter((node) => node.type === "button" && node.props.onClick);
  assert.deepEqual(
    chips.map((chip) => chip.key),
    ["2", "4", "3", "5"]
  );
  const renamed = ACTIONS.map((a) => (a.id === 7 ? { ...a, name: "Notes plus détaillées" } : a));
  assert.deepEqual(
    collect(renderTree(ActionChips, { ...props, actions: renamed }))
      .filter((node) => node.type === "button" && node.props.onClick)
      .map((node) => node.key),
    ["2", "4", "3", "5"],
    "a renamed Make notes longer stays hidden"
  );
  assert.deepEqual(
    chips.map((chip) => chip.props.disabled),
    [false, false, true, false],
    "a chip is disabled while its action can't run"
  );
  chips[0].props.onClick();
  assert.deepEqual(ran, ["Follow-up email"]);
});

test("hovering a chip shows what its action does above the row", async (t) => {
  let root;
  t.after(async () => {
    if (root) await React.act(async () => root.unmount());
  });
  installBrowserGlobals(t);
  const container = installInteractiveDom(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-note-action-chips-hover-",
    // Radix needs real layout; the menu isn't under test here.
    mockModules: {
      "/ui/dropdown-menu": `
        export const DropdownMenu = ({ children }) => children;
        export const DropdownMenuTrigger = ({ children }) => children;
        export const DropdownMenuContent = () => null;
      `,
    },
  });
  const ActionChips = (await vite.ssrLoadModule("/components/notes/ActionChips.tsx")).default;
  const { createRoot } = require("react-dom/client");
  root = createRoot(container);
  let ran = 0;
  const todos = action({
    id: 4,
    client_id: "todos",
    name: "Create to-dos",
    description: "List every to-do",
  });
  await React.act(async () =>
    root.render(
      React.createElement(ActionChips, {
        actions: [FOLLOW_UP, todos],
        // A disabled chip still shows what its action does.
        canRun: (a) => a !== FOLLOW_UP,
        onRunAction: () => ran++,
        onManageActions: () => {},
      })
    )
  );
  const chip = findElement(
    container,
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "Create to-dos"
  );
  const description = () => findElement(container, (el) => el.textContent === "List every to-do");
  const pointer = (type) =>
    React.act(async () => chip.dispatchEvent({ type, bubbles: true, relatedTarget: null }));

  assert.equal(description(), null);
  await pointer("pointerover");
  assert.ok(description(), "the hovered action's description shows");

  const card = description().parentNode.parentNode;
  assert.equal(
    card.textContent.trim(),
    "Create to-dosList every to-do",
    "the hover keeps its title and description without a destination badge"
  );
  assert.ok(
    findElement(card, (el) => el.tagName === "SVG"),
    "the action icon remains"
  );
  const followUpChip = findElement(container, (el) => el.tagName === "BUTTON");
  const strip = followUpChip.parentNode;
  const move = (from, to) =>
    React.act(async () =>
      from.dispatchEvent({ type: "pointerout", bubbles: true, relatedTarget: to })
    );
  await move(chip, strip);
  assert.ok(description(), "crossing the gap between chips keeps the card up");
  await move(strip, followUpChip);
  assert.equal(
    description(),
    null,
    "and the next chip, even a disabled one, swaps it to its own action"
  );
  assert.ok(card.textContent.trim().startsWith(followUpChip.textContent.trim()));
  assert.ok(
    findElement(container, (el) => el === card),
    "without remounting the card, so its entrance doesn't replay"
  );
  await move(followUpChip, null);
  assert.equal(
    findElement(container, (el) => el === card),
    null,
    "it goes once the pointer leaves the row"
  );

  await pointer("pointerover");
  await pointer("click");
  assert.equal(ran, 1);
  assert.equal(description(), null, "and once the action runs, so it can't cover the reply");
  await pointer("focusin");
  assert.ok(description(), "keyboard focus shows the same action preview without running it");
  assert.equal(ran, 1);
  await pointer("focusout");
  assert.equal(description(), null, "moving keyboard focus away dismisses the preview");
});

test("Make notes longer stays in docked chips and both All actions menus", async (t) => {
  const ActionChips = await load(t, "/components/notes/ActionChips.tsx");
  const props = {
    actions: ACTIONS,
    canRun: () => true,
    onRunAction: () => {},
    onManageActions: () => {},
  };
  for (const docked of [false, true]) {
    const tree = collect(renderTree(ActionChips, { ...props, docked }));
    const buttons = tree.filter((node) => node.type === "button" && node.props.onClick);
    assert.deepEqual(
      buttons.map((node) => node.key),
      docked ? ["2", "4", "3", "7", "5"] : ["2", "4", "3", "5"]
    );
    const menu = tree.find((node) => node.props.onManageActions);
    assert.equal(menu.props.actions, ACTIONS, "All actions still receives every action");
  }

  // All actions (the menu's trigger) leads the docked row and opens toward the chips.
  const order = (docked) =>
    collect(renderTree(ActionChips, { ...props, docked }))
      .filter((node) => node.props.align || (node.type === "button" && node.props.onClick))
      .map((node) => node.props.align ?? "chip");
  assert.deepEqual(order(true).slice(0, 2), ["start", "chip"]);
  assert.deepEqual(order(false).slice(-2), ["chip", "end"], "the in-view chat keeps it last");
});

test("the action menu lists every action, then Manage Actions", async (t) => {
  const ActionMenuItems = await load(t, "/components/notes/ActionMenuItems.tsx");
  const ran = [];
  const menuItems = collect(
    renderTree(ActionMenuItems, {
      actions: ACTIONS,
      canRun: (a) => a.output === "chat",
      onRunAction: (a) => ran.push(a.name),
      onManageActions: () => ran.push("manage"),
    })
  ).filter((node) => typeof node.type !== "string" && node.props.onClick);

  assert.equal(menuItems.length, ACTIONS.length + 1, "every action, then Manage Actions");
  assert.deepEqual(
    menuItems.slice(0, -1).map((item) => item.props.disabled),
    [false, false, true, true, false, false]
  );
  menuItems.at(-2).props.onClick();
  menuItems.at(-1).props.onClick();
  assert.deepEqual(ran, ["Create outline", "manage"]);
});

test("the action menu shows each action's name and description, without a destination tag", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, {
    cachePrefix: "openwhispr-note-action-menu-items-",
    mockModules: {
      "/ui/dropdown-menu": `
        import React from "react";
        export const DropdownMenuItem = ({ children }) => React.createElement("li", null, children);
        export const DropdownMenuSeparator = () => React.createElement("hr");
      `,
    },
  });
  const ActionMenuItems = (await vite.ssrLoadModule("/components/notes/ActionMenuItems.tsx"))
    .default;
  const markup = renderToStaticMarkup(
    React.createElement(ActionMenuItems, {
      actions: [
        action({ id: 4, name: "Create to-dos", description: "List every to-do" }),
        action({ id: 8, name: "Trim", description: "Shorten the summary", output: "summary" }),
      ],
      canRun: () => true,
      onRunAction: () => {},
      onManageActions: () => {},
    })
  );

  for (const text of ["Create to-dos", "List every to-do", "Trim", "Shorten the summary"]) {
    assert.ok(markup.includes(text), `shows "${text}"`);
  }
  assert.doesNotMatch(markup, /notes\.actions\.output\./, "no Chat / AI summary tag");
});

test("an action icon this build doesn't know shows a /", async (t) => {
  installBrowserGlobals(t);
  const vite = await createRendererServer(t, { cachePrefix: "openwhispr-action-icons-test-" });
  const { getActionIcon } = await vite.ssrLoadModule("/components/notes/actionIcons.ts");
  const icons = await vite.ssrLoadModule("/components/icons/index.ts");

  assert.equal(getActionIcon({ icon: "rocket" }), icons.SquareSlash);
});
