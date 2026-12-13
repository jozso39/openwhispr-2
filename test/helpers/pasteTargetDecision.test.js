const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  parseFocusFacts,
  decidePasteTarget,
  readFocusFacts,
  startPasteTargetCheck,
} = require("../../src/helpers/pasteTargetDecision");

// The terminal check the clipboard manager passes in, reduced to the names used here.
const isTerminal = (signature) => /terminal|kitty|iterm/i.test(signature);
const decide = (stdout) => decidePasteTarget(parseFocusFacts(stdout), { isTerminal });

// What `macos-text-monitor --focus-facts <pid>` prints, written out by hand in
// the helper's format for each kind of focus (RECORDED below holds real answers).
const facts = (lines) => lines.join("\n") + "\n";
const app = (bundleId, name, { chromium = 0, windows = 1 } = {}) => [
  "TRUSTED:1",
  "SECURE_INPUT:0",
  `BUNDLE_ID:${bundleId}`,
  `APP_NAME:${name}`,
  `EXECUTABLE:${name}`,
  `CHROMIUM:${chromium}`,
  `ONSCREEN_WINDOWS:${windows}`,
];
const liveTree = [
  "APP_ROLE_ERROR:0",
  "APP_ROLE:AXApplication",
  "WINDOW_ERROR:0",
  "WINDOW_ROLE:AXWindow",
];
const element = (role, ancestry, { value = 0, selectedText = 0, range = 0, stringValue } = {}) => [
  "FOCUS_ERROR:0",
  `ROLE:${role}`,
  `VALUE_SETTABLE:${value}`,
  `SELECTED_TEXT_SETTABLE:${selectedText}`,
  `TEXT_RANGE:${range}`,
  ...(stringValue === undefined ? [] : [`VALUE_IS_STRING:${stringValue}`]),
  `ANCESTRY:${ancestry}`,
];
const textArea = element("AXTextArea", "AXTextArea>AXScrollArea>AXWindow", {
  value: 1,
  selectedText: 1,
  range: 1,
  stringValue: 1,
});

const CASES = {
  textEditDocument: facts([...app("com.apple.TextEdit", "TextEdit"), ...liveTree, ...textArea]),
  notesSearchField: facts([
    ...app("com.apple.Notes", "Notes"),
    ...liveTree,
    ...element("AXTextField", "AXTextField>AXToolbar>AXWindow", {
      value: 1,
      selectedText: 1,
      range: 1,
      stringValue: 1,
    }),
    "SUBROLE:AXSearchField",
  ]),
  safariTextBox: facts([
    ...app("com.apple.Safari", "Safari"),
    ...liveTree,
    ...element("AXTextField", "AXTextField>AXGroup>AXWebArea>AXScrollArea>AXWindow", {
      value: 1,
      selectedText: 1,
      range: 1,
      stringValue: 1,
    }),
  ]),
  safariPageWithoutField: facts([
    ...app("com.apple.Safari", "Safari"),
    ...liveTree,
    ...element("AXWebArea", "AXWebArea>AXScrollArea>AXWindow"),
  ]),
  chromeDormantTree: facts([
    ...app("com.google.Chrome", "Google Chrome", { chromium: 1 }),
    "APP_ROLE_ERROR:0",
    "APP_ROLE:AXApplication",
    "WINDOW_ERROR:0",
    "WINDOW_ROLE:AXWindow",
    "FOCUS_ERROR:-25212",
  ]),
  vsCodeButtonFocused: facts([
    ...app("com.microsoft.VSCode", "Code", { chromium: 1 }),
    ...liveTree,
    ...element("AXButton", "AXButton>AXGroup>AXWebArea>AXWindow"),
  ]),
  slackBareWindow: facts([
    ...app("com.tinyspeck.slackmacgap", "Slack", { chromium: 1 }),
    ...liveTree,
    ...element("AXWindow", "AXWindow"),
  ]),
  terminalApp: facts([...app("com.apple.Terminal", "Terminal"), ...liveTree, ...textArea]),
  kittyWithoutAccessibility: facts([
    ...app("net.kovidgoyal.kitty", "kitty"),
    ...liveTree,
    ...element("AXButton", "AXButton>AXWindow"),
  ]),
  passwordField: facts([
    "TRUSTED:1",
    "SECURE_INPUT:1",
    ...app("com.apple.systempreferences", "System Settings").slice(2),
    ...liveTree,
    ...element("AXButton", "AXButton>AXWindow"),
  ]),
  gameWithoutTree: facts([
    ...app("com.example.game", "Game"),
    "APP_ROLE_ERROR:-25204",
    "WINDOW_ERROR:-25204",
    "FOCUS_ERROR:-25204",
  ]),
  customDrawnEditor: facts([
    ...app("com.sublimetext.4", "Sublime Text"),
    ...liveTree,
    ...element("AXGroup", "AXGroup>AXWindow"),
  ]),
  spreadsheetCell: facts([
    ...app("com.apple.iWork.Numbers", "Numbers"),
    ...liveTree,
    ...element("AXCell", "AXCell>AXRow>AXTable>AXLayoutArea>AXWindow"),
  ]),
  taskListOutline: facts([
    ...app("com.apple.reminders", "Reminders"),
    ...liveTree,
    ...element("AXOutline", "AXOutline>AXScrollArea>AXWindow"),
  ]),
  selectableStaticText: facts([
    ...app("com.apple.Preview", "Preview"),
    ...liveTree,
    ...element("AXStaticText", "AXStaticText>AXGroup>AXWindow", { range: 1 }),
  ]),
  controlWithUnreadValue: facts([
    ...app("com.example.native", "Native"),
    ...liveTree,
    ...element("AXButton", "AXButton>AXWindow", { value: 1 }),
  ]),
  noFocusWithWindows: facts([
    ...app("com.apple.Preview", "Preview"),
    ...liveTree,
    "FOCUS_ERROR:-25212",
  ]),
  focusedBareWindow: facts([
    ...app("com.apple.Preview", "Preview"),
    ...liveTree,
    ...element("AXWindow", "AXWindow"),
  ]),
  finderRename: facts([
    ...app("com.apple.finder", "Finder"),
    ...liveTree,
    ...element("AXTextField", "AXTextField>AXRow>AXOutline>AXScrollArea>AXWindow", {
      value: 1,
      selectedText: 1,
      range: 1,
      stringValue: 1,
    }),
  ]),

  finderDesktop: facts([
    ...app("com.apple.finder", "Finder", { windows: 0 }),
    "APP_ROLE_ERROR:0",
    "APP_ROLE:AXApplication",
    "WINDOW_ERROR:-25212",
    ...element("AXScrollArea", "AXScrollArea>AXApplication"),
  ]),
  finderListView: facts([
    ...app("com.apple.finder", "Finder"),
    ...liveTree,
    ...element("AXOutline", "AXOutline>AXScrollArea>AXSplitGroup>AXWindow"),
  ]),
  finderNoFocus: facts([
    ...app("com.apple.finder", "Finder", { windows: 0 }),
    "APP_ROLE_ERROR:0",
    "APP_ROLE:AXApplication",
    "WINDOW_ERROR:-25212",
    "FOCUS_ERROR:-25212",
  ]),
  nativeButton: facts([
    ...app("com.apple.systempreferences", "System Settings"),
    ...liveTree,
    ...element("AXButton", "AXButton>AXGroup>AXWindow"),
  ]),
  nativeCheckbox: facts([
    ...app("com.apple.systempreferences", "System Settings"),
    ...liveTree,
    ...element("AXCheckBox", "AXCheckBox>AXGroup>AXWindow", { value: 1, stringValue: 0 }),
  ]),
  nativeSlider: facts([
    ...app("com.apple.systempreferences", "System Settings"),
    ...liveTree,
    ...element("AXSlider", "AXSlider>AXGroup>AXWindow", { value: 1, stringValue: 0 }),
  ]),
  appWithNoWindow: facts([
    ...app("com.apple.Preview", "Preview", { windows: 0 }),
    "APP_ROLE_ERROR:0",
    "APP_ROLE:AXApplication",
    "WINDOW_ERROR:-25212",
    "FOCUS_ERROR:-25212",
  ]),
};

const PASTES = {
  textEditDocument: "text-element",
  notesSearchField: "text-element",
  safariTextBox: "browser",
  safariPageWithoutField: "browser",
  chromeDormantTree: "chromium",
  vsCodeButtonFocused: "chromium",
  slackBareWindow: "chromium",
  terminalApp: "terminal",
  kittyWithoutAccessibility: "terminal",
  passwordField: "secure-input",
  gameWithoutTree: "tree-unreadable",
  customDrawnEditor: "unrecognized-role",
  spreadsheetCell: "unrecognized-role",
  taskListOutline: "unrecognized-role",
  selectableStaticText: "text-element",
  controlWithUnreadValue: "text-element",
  noFocusWithWindows: "no-focus-with-windows",
  focusedBareWindow: "unrecognized-role",
  finderRename: "text-element",
};

const SKIPS = {
  finderDesktop: "finder-non-text",
  finderListView: "finder-non-text",
  finderNoFocus: "finder-no-focus",
  nativeButton: "non-text-control",
  nativeCheckbox: "non-text-control",
  nativeSlider: "non-text-control",
  appWithNoWindow: "no-window",
};

test("every case has an expected verdict", () => {
  assert.deepEqual(
    Object.keys(CASES).sort(),
    [...Object.keys(PASTES), ...Object.keys(SKIPS)].sort()
  );
});

for (const [name, reason] of Object.entries(PASTES)) {
  test(`pastes: ${name}`, () => {
    assert.deepEqual(decide(CASES[name]), { paste: true, reason });
  });
}

for (const [name, reason] of Object.entries(SKIPS)) {
  test(`shows the card: ${name}`, () => {
    assert.deepEqual(decide(CASES[name]), { paste: false, reason });
  });
}

// Answers the helper really gave on macOS 26.7.3, one app each, with the focus
// each had after opening (text roles only: the helper reads no content).
const RECORDED = [
  {
    name: "a TextEdit document",
    paste: true,
    reason: "text-element",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.apple.TextEdit",
      "APP_NAME:TextEdit",
      "EXECUTABLE:TextEdit",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:1",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXTextArea",
      "VALUE_SETTABLE:1",
      "SELECTED_TEXT_SETTABLE:1",
      "TEXT_RANGE:1",
      "VALUE_IS_STRING:1",
      "ANCESTRY:AXTextArea>AXScrollArea>AXWindow",
    ]),
  },
  {
    name: "Terminal",
    paste: true,
    reason: "terminal",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.apple.Terminal",
      "APP_NAME:Terminal",
      "EXECUTABLE:Terminal",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:1",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXTextArea",
      "VALUE_SETTABLE:0",
      "SELECTED_TEXT_SETTABLE:0",
      "TEXT_RANGE:1",
      "VALUE_IS_STRING:1",
      "ANCESTRY:AXTextArea>AXScrollArea>AXSplitGroup>AXWindow",
    ]),
  },
  {
    name: "kitty",
    paste: true,
    reason: "terminal",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:net.kovidgoyal.kitty",
      "APP_NAME:kitty",
      "EXECUTABLE:kitty",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:1",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXTextArea",
      "VALUE_SETTABLE:1",
      "SELECTED_TEXT_SETTABLE:0",
      "TEXT_RANGE:1",
      "VALUE_IS_STRING:1",
      "ANCESTRY:AXTextArea>AXWindow",
    ]),
  },
  {
    name: "Google Chrome",
    paste: true,
    reason: "chromium",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.google.Chrome",
      "APP_NAME:Google Chrome",
      "EXECUTABLE:Google Chrome",
      "CHROMIUM:1",
    ]),
  },
  {
    name: "Brave",
    paste: true,
    reason: "chromium",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.brave.Browser",
      "APP_NAME:Brave Browser",
      "EXECUTABLE:Brave Browser",
      "CHROMIUM:1",
    ]),
  },
  {
    name: "VS Code",
    paste: true,
    reason: "chromium",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.microsoft.VSCode",
      "APP_NAME:Code",
      "EXECUTABLE:Code",
      "CHROMIUM:1",
    ]),
  },
  {
    name: "Calculator",
    paste: true,
    reason: "unrecognized-role",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.apple.calculator",
      "APP_NAME:Calculator",
      "EXECUTABLE:Calculator",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:1",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXScrollArea",
      "VALUE_SETTABLE:0",
      "SELECTED_TEXT_SETTABLE:0",
      "TEXT_RANGE:0",
      "ANCESTRY:AXScrollArea>AXGroup>AXSplitGroup>AXGroup>AXWindow",
    ]),
  },
  {
    name: "the System Settings sidebar",
    paste: true,
    reason: "unrecognized-role",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.apple.systempreferences",
      "APP_NAME:System Settings",
      "EXECUTABLE:System Settings",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:1",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXOutline",
      "VALUE_SETTABLE:0",
      "SELECTED_TEXT_SETTABLE:0",
      "TEXT_RANGE:0",
      "ANCESTRY:AXOutline>AXScrollArea>AXScrollArea>AXGroup>AXGroup>AXSplitGroup>AXGroup>AXWindow",
    ]),
  },
  {
    name: "a Finder window's file list",
    paste: false,
    reason: "finder-non-text",
    stdout: facts([
      "TRUSTED:1",
      "SECURE_INPUT:0",
      "BUNDLE_ID:com.apple.finder",
      "APP_NAME:Finder",
      "EXECUTABLE:Finder",
      "CHROMIUM:0",
      "ONSCREEN_WINDOWS:4",
      "APP_ROLE_ERROR:0",
      "APP_ROLE:AXApplication",
      "WINDOW_ERROR:0",
      "WINDOW_ROLE:AXWindow",
      "FOCUS_ERROR:0",
      "ROLE:AXList",
      "SUBROLE:AXCollectionList",
      "VALUE_SETTABLE:0",
      "SELECTED_TEXT_SETTABLE:0",
      "TEXT_RANGE:0",
      "ANCESTRY:AXList>AXScrollArea>AXSplitGroup>AXSplitGroup>AXWindow",
    ]),
  },
];

for (const { name, paste, reason, stdout } of RECORDED) {
  test(`recorded: ${name} ${paste ? "pastes" : "shows the card"} (${reason})`, () => {
    assert.deepEqual(decide(stdout), { paste, reason });
  });
}

test("a text field inside a web page pastes in an app that is not a known browser", () => {
  const stdout = facts([
    ...app("com.example.webview", "Docs Viewer"),
    ...liveTree,
    ...element("AXGroup", "AXGroup>AXWebArea>AXScrollArea>AXWindow"),
  ]);
  assert.deepEqual(decide(stdout), { paste: true, reason: "text-element" });
});

test("a read that failed, was untrusted or came from an older helper pastes", () => {
  assert.deepEqual(decidePasteTarget(null), { paste: true, reason: "no-facts" });
  assert.deepEqual(decide(""), { paste: true, reason: "untrusted" });
  assert.deepEqual(decide("TRUSTED:0\n"), { paste: true, reason: "untrusted" });
  // A helper built before --focus-facts prints its usage error and this line.
  assert.deepEqual(decide("NO_ELEMENT\n"), { paste: true, reason: "untrusted" });
});

test("every fact a skip relies on must have been read", () => {
  const without = (name, prefix) =>
    CASES[name]
      .split("\n")
      .filter((line) => !line.startsWith(prefix))
      .join("\n");

  assert.equal(decide(without("nativeButton", "SECURE_INPUT:")).reason, "secure-input");
  assert.equal(decide(without("nativeButton", "CHROMIUM:")).reason, "chromium");
  assert.equal(decide(without("nativeButton", "APP_ROLE:")).reason, "tree-unreadable");
  assert.equal(decide(without("nativeButton", "ROLE:")).reason, "unknown-role");
  assert.equal(decide(without("nativeButton", "ANCESTRY:")).reason, "text-element");
  assert.equal(decide(without("nativeButton", "TEXT_RANGE:")).reason, "text-element");
  assert.equal(decide(without("nativeButton", "SELECTED_TEXT_SETTABLE:")).reason, "text-element");
  assert.equal(decide(without("appWithNoWindow", "ONSCREEN_WINDOWS:")).paste, true);
  assert.equal(decide(without("appWithNoWindow", "WINDOW_ERROR:")).paste, true);
  assert.equal(decide(without("finderDesktop", "FOCUS_ERROR:")).reason, "focus-unreadable");
  for (const name of Object.keys(SKIPS)) {
    assert.equal(decide(without(name, "TRUSTED:")).paste, true, name);
  }
});

test("parseFocusFacts keeps only well-formed facts", () => {
  assert.deepEqual(
    parseFocusFacts(
      [
        "TRUSTED:1",
        "SECURE_INPUT:maybe",
        "ONSCREEN_WINDOWS:2",
        "FOCUS_ERROR:-25212",
        "WINDOW_ERROR:",
        "APP_NAME:Name: with colon",
        "APP_NAME_B64:TmFtZQ==",
        "ANCESTRY:AXButton>AXWindow",
        "garbage",
        "",
      ].join("\n")
    ),
    {
      trusted: true,
      onScreenWindows: 2,
      focusError: -25212,
      appName: "Name: with colon",
      ancestry: ["AXButton", "AXWindow"],
    }
  );
});

function fakeHelper(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "focus-facts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "helper.sh");
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { command: file, args: [] };
}

test("readFocusFacts runs the helper for the pid and parses its answer", async (t) => {
  const resolved = fakeHelper(t, 'echo "TRUSTED:1"; echo "APP_NAME:$1 $2"');
  // A generous limit: the production one is tuned for the native helper, not a shell under load.
  assert.deepEqual(await readFocusFacts(resolved, 4242, 10_000), {
    trusted: true,
    appName: "--focus-facts 4242",
  });
});

test("readFocusFacts resolves null when the helper fails or takes too long", async (t) => {
  assert.equal(await readFocusFacts(fakeHelper(t, "echo TRUSTED:1; exit 1"), 1, 10_000), null);
  assert.equal(await readFocusFacts({ command: "/nonexistent/helper", args: [] }, 1), null);

  const startedAt = Date.now();
  assert.equal(await readFocusFacts(fakeHelper(t, "sleep 5"), 1, 100), null);
  assert.ok(Date.now() - startedAt < 2000);
});

test("a paste verdict costs one read", async () => {
  let reads = 0;
  const reports = [];
  const shouldSkip = startPasteTargetCheck(
    async () => {
      reads += 1;
      return parseFocusFacts(CASES.textEditDocument);
    },
    (read) => decidePasteTarget(read, { isTerminal }),
    (report) => reports.push(report)
  );

  assert.equal(await shouldSkip(), false);
  assert.equal(await shouldSkip(), false);
  assert.equal(reads, 1);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].paste, true);
  assert.equal(reports[0].reason, "text-element");
  assert.equal(typeof reports[0].elapsedMs, "number");
});

test("the first read starts before the verdict is asked for", async () => {
  let reads = 0;
  startPasteTargetCheck(async () => {
    reads += 1;
    return null;
  }, decidePasteTarget);
  assert.equal(reads, 1);
});

test("a skip is read again and skips only when both reads agree", async () => {
  const run = async (answers) => {
    let reads = 0;
    const shouldSkip = startPasteTargetCheck(
      async () => parseFocusFacts(answers[reads++]),
      (read) => decidePasteTarget(read, { isTerminal })
    );
    return { skip: await shouldSkip(), reads };
  };

  assert.deepEqual(await run([CASES.finderDesktop, CASES.finderDesktop]), {
    skip: true,
    reads: 2,
  });
  // The user clicked into a field while the app was coming forward.
  assert.deepEqual(await run([CASES.finderDesktop, CASES.finderRename]), {
    skip: false,
    reads: 2,
  });
});

test("a read that throws pastes", async () => {
  const shouldSkip = startPasteTargetCheck(async () => {
    throw new Error("spawn failed");
  }, decidePasteTarget);
  assert.equal(await shouldSkip(), false);
});
