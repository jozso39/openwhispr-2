const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { EventEmitter } = require("node:events");
const childProcess = require("node:child_process");

const selectionManagerPath = require.resolve("../../src/helpers/selectionManager");
// selectionManager requires "./debugLogger" at load.
const debugLoggerStub = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  trace: () => {},
  log: () => {},
  error: () => {},
};

const originalLoad = Module._load;

function loadSelectionManager({ spawn, execFile } = {}) {
  delete require.cache[selectionManagerPath];
  Module._load = function loadWithElectronMock(request, parent, isMain) {
    if (request === "electron") {
      return { clipboard: { readText: () => "", writeText: () => {} } };
    }
    if (request === "./debugLogger") {
      return debugLoggerStub;
    }
    if (request === "child_process" && (spawn || execFile)) {
      return { ...childProcess, ...(spawn && { spawn }), ...(execFile && { execFile }) };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require("../../src/helpers/selectionManager");
  } finally {
    Module._load = originalLoad;
  }
}

const SelectionManager = loadSelectionManager();

// Answers keyed by the command line; anything else fails like a missing tool.
function loadWithExecFile(outputs) {
  return loadSelectionManager({
    execFile: (command, args, options, callback) => {
      const stdout = outputs[[command, ...args].join(" ")];
      callback(stdout === undefined ? new Error("failed") : null, stdout ?? "", "");
    },
  });
}

test("a Hyprland target carries the pid hyprctl reports", async () => {
  const activeWindow = (fields) => ({
    "hyprctl activewindow -j": JSON.stringify({ address: "0xabc", class: "Gedit", ...fields }),
  });
  const read = (outputs) =>
    new (loadWithExecFile(outputs))({
      clipboardManager: { commandExists: (command) => command === "hyprctl" },
      platform: "linux",
      now: () => 1000,
    })._getLinuxTarget();

  assert.deepEqual(await read(activeWindow({ pid: 444 })), {
    kind: "hyprland-window",
    id: "0xabc",
    windowClass: "gedit",
    pid: 444,
  });
  assert.equal((await read(activeWindow({}))).pid, null);
  assert.equal((await read(activeWindow({ pid: -1 }))).pid, null);
});

test("start target captures share in-flight and recent work", async () => {
  let now = 1000;
  let calls = 0;
  const resolvers = [];
  const manager = new SelectionManager({
    clipboardManager: {},
    textEditMonitor: {},
    platform: "linux",
    now: () => now,
  });
  manager._probeTarget = () => {
    calls += 1;
    return new Promise((resolve) => resolvers.push(resolve));
  };

  const first = manager.captureTarget();
  const joined = manager.captureTarget();
  assert.equal(calls, 1);
  resolvers[0]({ kind: "atspi-pid", id: "1" });
  await Promise.all([first, joined]);

  const reused = manager.captureTarget();
  assert.equal(calls, 1);
  await reused;

  now += 250;
  const refreshed = manager.captureTarget();
  assert.equal(calls, 2);
  resolvers[1]({ kind: "atspi-pid", id: "2" });
  await refreshed;
});

test("a failed target probe is retried rather than reused", async () => {
  let calls = 0;
  const manager = new SelectionManager({
    clipboardManager: {},
    textEditMonitor: {},
    platform: "linux",
    now: () => 1000,
  });
  manager._probeTarget = async () => {
    calls += 1;
    return null;
  };

  await manager.captureTarget();
  await manager.captureTarget();
  assert.equal(calls, 2);
});

test("a forced probe stays fresh and older work cannot overwrite it", async () => {
  const clipboardManager = { runClipboardOperation: (operation) => operation() };
  const manager = new SelectionManager({
    clipboardManager,
    textEditMonitor: {},
    platform: "linux",
    now: () => 1000,
  });
  const resolvers = [];
  manager._getLinuxTarget = () => new Promise((resolve) => resolvers.push(resolve));

  const first = manager.captureTarget();
  const second = manager.captureTarget({ force: true });
  resolvers[1]({ kind: "atspi-pid", id: "2" });
  await second;
  resolvers[0]({ kind: "atspi-pid", id: "1" });
  await first;

  assert.deepEqual(manager.lastTarget, { kind: "atspi-pid", id: "2" });
});

test("Wayland target lookup attempts AT-SPI once", async () => {
  const spawnCalls = [];
  const SpawningSelectionManager = loadSelectionManager({
    spawn: (command, args) => {
      spawnCalls.push({ command, args });
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      process.nextTick(() => child.emit("close", 1));
      return child;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: {
      _isWayland: () => true,
      commandExists: () => false,
      resolveLinuxFastPasteBinary: () => "/tmp/linux-fast-paste",
    },
    platform: "linux",
    now: () => 1000,
  });

  assert.equal(await manager._getLinuxTarget(), null);
  assert.equal(await manager._getLinuxTarget(), null);
  assert.deepEqual(spawnCalls, [
    { command: "/tmp/linux-fast-paste", args: ["--atspi-target"] },
    { command: "/tmp/linux-fast-paste", args: ["--atspi-target"] },
  ]);
});

test("an AT-SPI timeout opens a cooldown and retries after it expires", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 1000;
  let spawns = 0;
  let kills = 0;
  const SpawningSelectionManager = loadSelectionManager({
    spawn: () => {
      spawns += 1;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {
        kills += 1;
      };
      return child;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: {
      resolveLinuxFastPasteBinary: () => "/tmp/linux-fast-paste",
    },
    platform: "linux",
    now: () => now,
  });

  const first = manager._getLinuxAtspiTarget();
  t.mock.timers.tick(2000);
  assert.equal(await first, null);
  assert.equal(spawns, 1);
  assert.equal(kills, 1);

  const cooledTarget = manager._getLinuxAtspiTarget();
  assert.equal(spawns, 1, "a target probe must not spawn during the cooldown");
  assert.equal(await cooledTarget, null);

  now += 2000;
  const retry = manager._getLinuxAtspiTarget();
  t.mock.timers.tick(2000);
  assert.equal(await retry, null);
  assert.equal(spawns, 2);
  assert.equal(kills, 2);
});

test("older AT-SPI timeouts cannot cool down a newer successful probe", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let spawns = 0;
  const SpawningSelectionManager = loadSelectionManager({
    spawn: () => {
      spawns += 1;
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      if (spawns >= 2) {
        process.nextTick(() => {
          child.stdout.emit("data", "TARGET ATSPI 42\n");
          child.emit("close", 0);
        });
      }
      return child;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: {
      resolveLinuxFastPasteBinary: () => "/tmp/linux-fast-paste",
    },
    platform: "linux",
    now: () => 1000,
  });

  const olderTarget = manager._getLinuxAtspiTarget();
  const newer = manager._getLinuxAtspiTarget();
  assert.deepEqual(await newer, { kind: "atspi-pid", id: "42" });
  t.mock.timers.tick(2000);
  assert.equal(await olderTarget, null);

  const next = manager._getLinuxAtspiTarget();
  assert.equal(spawns, 3, "the older timeout may not open a cooldown");
  assert.deepEqual(await next, { kind: "atspi-pid", id: "42" });
});

// The Windows paste path restores the window captured at record start (#859).
// getWinTarget hands the paste that HWND exactly as --detect-only printed
// it ("TARGET %p", hex) so the binary's base-16 --restore-window parse round-trips.
test("getWinTarget returns the hex HWND a win32 probe captured (#859)", async () => {
  const spawnCalls = [];
  const SpawningSelectionManager = loadSelectionManager({
    spawn: (command, args) => {
      spawnCalls.push({ command, args });
      const probe = new EventEmitter();
      probe.stdout = new EventEmitter();
      probe.stderr = new EventEmitter();
      process.nextTick(() => {
        probe.stdout.emit(
          "data",
          "TARGET 00001A2B\nWINDOW_CLASS Chrome_WidgetWin_1\nIS_TERMINAL false\n"
        );
        probe.emit("close", 0);
      });
      return probe;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: { resolveWindowsFastPasteBinary: () => "/tmp/windows-fast-paste.exe" },
    textEditMonitor: {},
    platform: "win32",
    now: () => 1000,
  });

  await manager.captureTarget();

  assert.deepEqual(spawnCalls, [
    { command: "/tmp/windows-fast-paste.exe", args: ["--detect-only"] },
  ]);
  assert.equal((await manager.getWinTarget())?.id, "00001A2B");
});

test("the app context of a win32 target carries its exe, class and window title", async () => {
  const SpawningSelectionManager = loadSelectionManager({
    spawn: () => {
      const probe = new EventEmitter();
      probe.stdout = new EventEmitter();
      probe.stderr = new EventEmitter();
      process.nextTick(() => {
        probe.stdout.emit(
          "data",
          "TARGET 00001A2B\nWINDOW_CLASS Chrome_WidgetWin_1\nEXE_NAME chrome.exe\n" +
            "WINDOW_TITLE Inbox - Gmail - Google Chrome\nIS_TERMINAL false\n"
        );
        probe.emit("close", 0);
      });
      return probe;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: { resolveWindowsFastPasteBinary: () => "/tmp/windows-fast-paste.exe" },
    textEditMonitor: {},
    platform: "win32",
    now: () => 1000,
  });

  const capture = manager.captureTarget();
  const context = manager.getTargetAppContext();
  await capture;

  assert.deepEqual(await context, {
    appSignature: "chrome.exe Chrome_WidgetWin_1",
    windowTitle: "Inbox - Gmail - Google Chrome",
  });
  // The title stays in the main process: the target itself never carries it.
  assert.equal(JSON.stringify(manager.lastTarget).includes("Inbox"), false);
});

test("the app context of a macOS target names the app from its pid", async () => {
  const manager = new SelectionManager({
    clipboardManager: {},
    textEditMonitor: {
      lastTargetPid: 42,
      getAppContext: async (pid) =>
        pid === 42
          ? { appName: "Google Chrome", bundleId: "com.google.Chrome", urlHost: "mail.google.com" }
          : null,
    },
    platform: "darwin",
    now: () => 1000,
  });

  assert.deepEqual(await manager.getTargetAppContext(), {
    appSignature: "Google Chrome com.google.Chrome",
    windowTitle: undefined,
    urlHost: "mail.google.com",
  });
});

test("an X11 target's window title is read only when the app context is asked for", async () => {
  const calls = [];
  const ExecSelectionManager = loadSelectionManager({
    execFile: (command, args, _options, callback) => {
      calls.push([command, ...args]);
      callback(null, "Inbox - Gmail - Mozilla Firefox\n", "");
    },
  });
  const manager = new ExecSelectionManager({
    clipboardManager: {},
    textEditMonitor: {},
    platform: "linux",
    now: () => 1000,
  });
  manager.lastTarget = { kind: "x11-window", id: "7", windowClass: "firefox" };

  assert.deepEqual(await manager.getTargetAppContext(), {
    appSignature: "firefox",
    windowTitle: "Inbox - Gmail - Mozilla Firefox",
  });
  assert.deepEqual(calls, [["xdotool", "getwindowname", "7"]]);
});

test("an AT-SPI target is named from its pid and titled from its window", async () => {
  let stdout = "";
  const SpawningSelectionManager = loadSelectionManager({
    spawn: () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      process.nextTick(() => {
        child.stdout.emit("data", stdout);
        child.emit("close", 0);
      });
      return child;
    },
  });
  const manager = new SpawningSelectionManager({
    clipboardManager: { resolveLinuxFastPasteBinary: () => "/tmp/linux-fast-paste" },
    textEditMonitor: {},
    platform: "linux",
    now: () => 1000,
  });
  manager._readTargetNames = async (pid) => (pid === "42" ? "chrome" : "");
  const title = "Inbox - Gmail - Google Chrome";

  stdout = `TARGET ATSPI 42\nWINDOW_TITLE_B64 ${Buffer.from(title).toString("base64")}\n`;
  manager.lastTarget = await manager._getLinuxAtspiTarget();
  assert.deepEqual(manager.lastTarget, { kind: "atspi-pid", id: "42" });
  assert.deepEqual(await manager.getTargetAppContext(), {
    appSignature: "chrome",
    windowTitle: title,
  });

  // An older helper prints no title.
  stdout = "TARGET ATSPI 42\n";
  manager.lastTarget = await manager._getLinuxAtspiTarget();
  assert.deepEqual(await manager.getTargetAppContext(), {
    appSignature: "chrome",
    windowTitle: null,
  });
  assert.equal(
    await new SelectionManager({ platform: "linux", textEditMonitor: {} }).getTargetAppContext(),
    null
  );
});

// captureTarget() nulls lastTarget while its probe runs; a paste racing the
// stop-press probe must wait for the answer instead of restoring nothing.
test("getWinTarget waits for an in-flight probe before answering", async () => {
  const manager = new SelectionManager({
    clipboardManager: {},
    textEditMonitor: {},
    platform: "win32",
    now: () => 1000,
  });
  let resolveProbe;
  manager._probeTarget = () => new Promise((resolve) => (resolveProbe = resolve));

  const probe = manager.captureTarget();
  const pending = manager.getWinTarget();
  resolveProbe({ kind: "win-hwnd", id: "0000F00D" });
  await probe;

  assert.equal((await pending)?.id, "0000F00D");
});

test("getWinTarget is null without a capture or with a non-Windows target", async () => {
  const manager = new SelectionManager({
    clipboardManager: {},
    textEditMonitor: {},
    platform: "linux",
    now: () => 1000,
  });
  assert.equal(await manager.getWinTarget(), null);

  manager.lastTarget = { kind: "x11-window", id: "7" };
  assert.equal(await manager.getWinTarget(), null);
});
