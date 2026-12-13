const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const clipboardCalls = [];
const fakeClipboard = new Proxy(
  {},
  {
    get: (_target, method) =>
      method === "availableFormats"
        ? () => (clipboardCalls.push(method), [])
        : () => (clipboardCalls.push(method), ""),
  }
);

const originalLoad = Module._load;
Module._load = function loadWithElectron(request, parent, isMain) {
  if (request === "electron") {
    return {
      clipboard: fakeClipboard,
      systemPreferences: { isTrustedAccessibilityClient: () => true },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const ClipboardManager = require("../../src/helpers/clipboard");
Module._load = originalLoad;

// The production limit is tuned for the native helper, not a shell script under load.
const HELPER_TIMEOUT_MS = 10_000;

function onPlatform(t, platform) {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: platform });
  t.after(() => Object.defineProperty(process, "platform", original));
}

function macManager(t) {
  onPlatform(t, "darwin");
  clipboardCalls.length = 0;
  const manager = new ClipboardManager();
  const pastes = [];
  manager.resolveFastPasteBinary = () => null;
  manager.checkAccessibilityPermissions = async () => true;
  manager.pasteMacOS = async (_original, options) => {
    pastes.push(options.expectedClipboardText);
    return { restoreComplete: Promise.resolve() };
  };
  return { manager, pastes };
}

test("a dictation with no text target is not pasted and leaves the clipboard alone", async (t) => {
  const { manager, pastes } = macManager(t);

  const result = await manager.pasteText("dictated text", { noTextTarget: async () => true });

  assert.equal(result.pasted, false);
  assert.equal(result.reason, "no-text-target");
  assert.deepEqual(pastes, []);
  assert.deepEqual(clipboardCalls, []);
});

test("a dictation with a text target pastes as before", async (t) => {
  const { manager, pastes } = macManager(t);

  const result = await manager.pasteText("dictated text", { noTextTarget: async () => false });

  assert.notEqual(result.pasted, false);
  assert.deepEqual(pastes, ["dictated text"]);
  assert.ok(clipboardCalls.includes("writeText"));
});

test("a paste without the check never asks about the target", async (t) => {
  const { manager, pastes } = macManager(t);

  await manager.pasteText("dictated text", {});

  assert.deepEqual(pastes, ["dictated text"]);
});

function fakeMonitor(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "text-target-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "helper.sh");
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { resolveBinary: () => ({ command: file, args: [] }) };
}

const FINDER_DESKTOP = [
  "TRUSTED:1",
  "SECURE_INPUT:0",
  "BUNDLE_ID:com.apple.finder",
  "APP_NAME:Finder",
  "EXECUTABLE:Finder",
  "CHROMIUM:0",
  "ONSCREEN_WINDOWS:0",
  "APP_ROLE_ERROR:0",
  "APP_ROLE:AXApplication",
  "WINDOW_ERROR:-25212",
  "FOCUS_ERROR:0",
  "ROLE:AXScrollArea",
  "VALUE_SETTABLE:0",
  "SELECTED_TEXT_SETTABLE:0",
  "TEXT_RANGE:0",
  "ANCESTRY:AXScrollArea>AXApplication",
];
const print = (lines) => lines.map((line) => `echo "${line}"`).join("\n");

test("startTextTargetCheck skips the paste for the Finder desktop", async (t) => {
  const { manager, pastes } = macManager(t);
  const noTextTarget = manager.startTextTargetCheck(
    fakeMonitor(t, print(FINDER_DESKTOP)),
    673,
    HELPER_TIMEOUT_MS
  );

  const result = await manager.pasteText("dictated text", { noTextTarget });

  assert.equal(result.reason, "no-text-target");
  assert.deepEqual(pastes, []);
});

test("startTextTargetCheck pastes into a terminal whatever its focus reports", async (t) => {
  const { manager, pastes } = macManager(t);
  const terminal = FINDER_DESKTOP.map((line) =>
    line
      .replace("com.apple.finder", "com.apple.Terminal")
      .replace(/Finder/, "Terminal")
      .replace("ROLE:AXScrollArea", "ROLE:AXButton")
  );
  const noTextTarget = manager.startTextTargetCheck(
    fakeMonitor(t, print(terminal)),
    669,
    HELPER_TIMEOUT_MS
  );

  await manager.pasteText("dictated text", { noTextTarget });

  assert.deepEqual(pastes, ["dictated text"]);
});

test("startTextTargetCheck pastes when the helper fails", async (t) => {
  const { manager, pastes } = macManager(t);
  const noTextTarget = manager.startTextTargetCheck(fakeMonitor(t, "exit 1"), 673);

  await manager.pasteText("dictated text", { noTextTarget });

  assert.deepEqual(pastes, ["dictated text"]);
});

test("startTextTargetCheck has nothing to check without a target, a helper, or macOS", async (t) => {
  const { manager } = macManager(t);
  const monitor = fakeMonitor(t, print(FINDER_DESKTOP));

  assert.equal(manager.startTextTargetCheck(monitor, null), null);
  assert.equal(manager.startTextTargetCheck({ resolveBinary: () => null }, 673), null);
  assert.equal(manager.startTextTargetCheck(undefined, 673), null);

  onPlatform(t, "win32");
  assert.equal(manager.startTextTargetCheck(monitor, 673), null);
});
