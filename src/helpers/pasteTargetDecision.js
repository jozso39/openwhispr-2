// Whether a finished dictation has somewhere to go.
//
// A paste is a blind Cmd+V into whatever has keyboard focus, so with the Finder
// desktop or a button focused the dictated text goes nowhere. `macos-text-monitor
// --focus-facts <pid>` reports what accessibility knows about the target's
// focus and `decidePasteTarget` reads it. The verdict fails toward pasting:
// the paste is skipped only on positive evidence that nothing there takes
// text. Anything unreadable, dormant or unfamiliar pastes exactly as before
// (terminals, browsers, Chromium and Electron apps, password fields, games).

const { execFile } = require("child_process");
const { isBrowserSignature } = require("./toneAppCategories");

const AX_SUCCESS = 0;
const AX_NO_VALUE = -25212;
const FINDER_BUNDLE_ID = "com.apple.finder";

// Longer than a healthy read (one process spawn plus a handful of accessibility
// calls) and short enough that a hung app can't hold the paste.
const FOCUS_FACTS_TIMEOUT_MS = 400;

// Roles that hold text, or hold content that decides for itself what a paste
// does (a web page). Found on the focused element or anywhere above it.
const TEXT_ROLES = new Set([
  "AXTextField",
  "AXTextArea",
  "AXComboBox",
  "AXSearchField",
  "AXWebArea",
]);
const TEXT_SUBROLES = new Set(["AXSecureTextField", "AXSearchField"]);

// Controls no app pastes text into. Deliberately without lists, tables,
// outlines, groups, images and scroll areas: a spreadsheet cell, a task list
// or a custom-drawn editor can report one of those and still take a paste.
const NON_TEXT_CONTROL_ROLES = new Set([
  "AXButton",
  "AXCheckBox",
  "AXRadioButton",
  "AXRadioGroup",
  "AXPopUpButton",
  "AXMenuButton",
  "AXSlider",
  "AXDisclosureTriangle",
  "AXColorWell",
  "AXIncrementor",
  "AXTabGroup",
]);

const FLAG_FIELDS = {
  TRUSTED: "trusted",
  SECURE_INPUT: "secureInput",
  CHROMIUM: "chromium",
  VALUE_SETTABLE: "valueSettable",
  SELECTED_TEXT_SETTABLE: "selectedTextSettable",
  TEXT_RANGE: "textRange",
  VALUE_IS_STRING: "valueIsString",
};
const NUMBER_FIELDS = {
  ONSCREEN_WINDOWS: "onScreenWindows",
  APP_ROLE_ERROR: "appRoleError",
  WINDOW_ERROR: "windowError",
  FOCUS_ERROR: "focusError",
};
const TEXT_FIELDS = {
  BUNDLE_ID: "bundleId",
  APP_NAME: "appName",
  EXECUTABLE: "executable",
  APP_ROLE: "appRole",
  WINDOW_ROLE: "windowRole",
  ROLE: "role",
  SUBROLE: "subrole",
};

/**
 * `--focus-facts` output as an object. A fact the helper could not read is
 * absent, which every rule below reads as "paste".
 */
function parseFocusFacts(stdout) {
  const facts = {};
  for (const line of String(stdout || "").split("\n")) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1);
    if (FLAG_FIELDS[key]) {
      if (value === "1" || value === "0") facts[FLAG_FIELDS[key]] = value === "1";
    } else if (NUMBER_FIELDS[key]) {
      if (/^-?\d+$/.test(value)) facts[NUMBER_FIELDS[key]] = Number(value);
    } else if (TEXT_FIELDS[key]) {
      if (value) facts[TEXT_FIELDS[key]] = value;
    } else if (key === "ANCESTRY") {
      facts.ancestry = value ? value.split(">") : [];
    }
  }
  return facts;
}

function takesText(facts) {
  return (
    TEXT_ROLES.has(facts.role) ||
    TEXT_SUBROLES.has(facts.subrole) ||
    facts.selectedTextSettable !== false ||
    facts.textRange !== false ||
    (facts.valueSettable !== false && facts.valueIsString !== false) ||
    !Array.isArray(facts.ancestry) ||
    facts.ancestry.some((role) => TEXT_ROLES.has(role))
  );
}

const paste = (reason) => ({ paste: true, reason });
const skip = (reason) => ({ paste: false, reason });

/**
 * @param {object|null} facts parseFocusFacts output, or null when the read failed.
 * @param {{ isTerminal?: (signature: string) => boolean }} [options]
 * @returns {{ paste: boolean, reason: string }}
 */
function decidePasteTarget(facts, { isTerminal = () => false } = {}) {
  if (!facts) return paste("no-facts");
  if (facts.trusted !== true) return paste("untrusted");
  // Secure input is on while a password field has focus, including the ones a
  // dormant tree hides.
  if (facts.secureInput !== false) return paste("secure-input");
  if (facts.chromium !== false) return paste("chromium");

  const signature = [facts.appName, facts.executable, facts.bundleId].filter(Boolean).join(" ");
  if (!signature) return paste("unknown-app");
  if (isTerminal(signature)) return paste("terminal");
  if (isBrowserSignature(signature)) return paste("browser");

  // An app whose tree doesn't even name its own role answers nothing reliably.
  if (facts.appRoleError !== AX_SUCCESS || facts.appRole !== "AXApplication") {
    return paste("tree-unreadable");
  }

  const isFinder = facts.bundleId === FINDER_BUNDLE_ID;

  if (facts.focusError === AX_SUCCESS) {
    if (!facts.role) return paste("unknown-role");
    if (takesText(facts)) return paste("text-element");
    // Finder has no custom text views: whatever isn't a rename or search field
    // (the desktop, an icon, list or column view) takes no text.
    if (isFinder) return skip("finder-non-text");
    if (NON_TEXT_CONTROL_ROLES.has(facts.role)) return skip("non-text-control");
    return paste("unrecognized-role");
  }

  if (facts.focusError === AX_NO_VALUE) {
    if (isFinder) return skip("finder-no-focus");
    // "No focused element" alone is also what a dormant tree says. With no
    // window of the app on screen either, there is no field a paste could reach.
    if (facts.windowError === AX_NO_VALUE && facts.onScreenWindows === 0) {
      return skip("no-window");
    }
    return paste("no-focus-with-windows");
  }

  return paste("focus-unreadable");
}

/**
 * Runs the helper once. Resolves the parsed facts, or null when the helper is
 * missing, fails, or doesn't answer in time.
 * @param {{ command: string, args: string[] }} resolved TextEditMonitor.resolveBinary()
 */
function readFocusFacts(resolved, pid, timeoutMs = FOCUS_FACTS_TIMEOUT_MS) {
  return new Promise((resolve) => {
    execFile(
      resolved.command,
      [...resolved.args, "--focus-facts", String(pid)],
      { timeout: timeoutMs },
      (error, stdout) => resolve(error ? null : parseFocusFacts(stdout))
    );
  });
}

/**
 * Starts reading the target's focus now, while the caller brings the target
 * forward, and returns a function that resolves true when the paste should be
 * skipped. A paste verdict costs that one read. A skip verdict is read once
 * more first: by then the target is frontmost, and a skip that doesn't hold
 * both times pastes.
 * @param {() => Promise<object|null>} readFacts
 * @param {(facts: object|null) => { paste: boolean, reason: string }} decide
 * @param {(report: { paste: boolean, reason: string, elapsedMs: number }) => void} [onVerdict]
 */
function startPasteTargetCheck(readFacts, decide, onVerdict) {
  const startedAt = Date.now();
  const verdictOf = (read) => read.then(decide, () => decide(null));
  const first = verdictOf(readFacts());
  let settled = null;
  return () => {
    settled ??= (async () => {
      let verdict = await first;
      if (!verdict.paste) verdict = await verdictOf(readFacts());
      onVerdict?.({ ...verdict, elapsedMs: Date.now() - startedAt });
      return !verdict.paste;
    })();
    return settled;
  };
}

module.exports = {
  FOCUS_FACTS_TIMEOUT_MS,
  parseFocusFacts,
  decidePasteTarget,
  readFocusFacts,
  startPasteTargetCheck,
};
