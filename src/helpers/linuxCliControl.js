const fs = require("fs");
const path = require("path");
const { resolveExecutablePath } = require("./linuxAutostart");

const CONTROL_FLAG_MAP = Object.freeze({
  "--toggle": { action: "toggle-dictation", dbusMethod: "Toggle" },
  "--toggle-dictation": { action: "toggle-dictation", dbusMethod: "Toggle" },
  "--start-dictation": { action: "start-dictation", dbusMethod: "StartDictation" },
  "--stop-dictation": { action: "stop-dictation", dbusMethod: "StopDictation" },
  "--cancel-dictation": { action: "cancel-dictation", dbusMethod: "CancelDictation" },
  "--toggle-meeting": { action: "toggle-meeting", dbusMethod: "ToggleMeeting" },
});

// Flags of removed features. A compositor binding or script written for an
// older build may still pass them: they are read as control flags that do
// nothing, so they never fall through to a launch that opens the app.
const RETIRED_CONTROL_FLAGS = new Set(["--toggle-voice-agent", "--toggle-translation"]);

function parseLinuxControlArgv(argv) {
  if (!Array.isArray(argv)) return null;
  for (const arg of argv) {
    if (typeof arg !== "string") continue;
    const flag = arg.trim();
    const match = CONTROL_FLAG_MAP[flag];
    if (match) return { flag, ...match };
    if (RETIRED_CONTROL_FLAGS.has(flag)) return { flag, action: "retired", dbusMethod: null };
  }
  return null;
}

function dispatchLinuxControlAction(action, windowManager) {
  if (!windowManager) return false;
  switch (action) {
    case "toggle-dictation":
      windowManager.sendToggleDictation();
      return true;
    case "start-dictation":
      windowManager.startDictationExternal();
      return true;
    case "stop-dictation":
      windowManager.stopDictationExternal();
      return true;
    case "cancel-dictation":
      windowManager.cancelDictationExternal();
      return true;
    case "retired":
      return true;
    case "toggle-meeting":
      void windowManager.startManualMeeting({ activate: false, startSource: "hotkey" });
      return true;
    default:
      return false;
  }
}

function isBinaryOnPath(name, envPath = process.env.PATH || "") {
  for (const dir of envPath.split(":")) {
    if (!dir) continue;
    try {
      fs.accessSync(path.join(dir, name), fs.constants.X_OK);
      return true;
    } catch {}
  }
  return false;
}

function quoteShellPath(filePath) {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(filePath)) return filePath;
  return `'${filePath.replace(/'/g, "'\\''")}'`;
}

function resolveLinuxCompositorBindCommand() {
  if (process.env.APPIMAGE) {
    return `${quoteShellPath(process.env.APPIMAGE)} --toggle-dictation`;
  }
  if (process.env.NODE_ENV === "development" || isBinaryOnPath("open-whispr")) {
    return "open-whispr --toggle-dictation";
  }
  if (isBinaryOnPath("openwhispr") && !process.execPath.endsWith("-app")) {
    return "open-whispr --toggle-dictation";
  }
  if (process.execPath.endsWith("-app")) {
    return `${quoteShellPath(resolveExecutablePath())} --toggle-dictation`;
  }
  return "open-whispr --toggle-dictation";
}

module.exports = {
  CONTROL_FLAG_MAP,
  parseLinuxControlArgv,
  dispatchLinuxControlAction,
  resolveLinuxCompositorBindCommand,
};
