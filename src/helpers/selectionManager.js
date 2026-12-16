const { execFile, spawn } = require("child_process");
const debugLogger = require("./debugLogger");

// Ceiling for one helper run.
const COPY_TIMEOUT_MS = 1200;
const ATSPI_TARGET_TIMEOUT_MS = 2000;
const TARGET_CAPTURE_FRESHNESS_MS = 250;
const ATSPI_COOLDOWN_MS = 2000;

function runFile(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: options.timeout || COPY_TIMEOUT_MS },
      (error, stdout, stderr) => {
        resolve({
          success: !error,
          stdout: stdout?.toString?.() || "",
          stderr: stderr?.toString?.() || error?.message || "",
        });
      }
    );
  });
}

function runSpawn(command, args, options = {}) {
  return new Promise((resolve) => {
    const { timeout = COPY_TIMEOUT_MS, ...spawnOptions } = options;
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...spawnOptions,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (success, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ success, timedOut, stdout, stderr });
    };
    child.stdout?.on("data", (chunk) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk) => (stderr += chunk.toString()));
    child.on("error", (error) => {
      stderr += error.message;
      finish(false);
    });
    child.on("close", (code) => finish(code === 0));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(false, true);
    }, timeout);
  });
}

class SelectionManager {
  constructor({
    clipboardManager,
    textEditMonitor,
    platform = process.platform,
    now = Date.now,
  } = {}) {
    this.clipboardManager = clipboardManager;
    this.textEditMonitor = textEditMonitor;
    this.platform = platform;
    this.now = now;
    this.lastTarget = null;
    // Window titles sit beside their target, never on it, so a capture
    // result handed to the renderer can't carry one.
    this._targetTitles = new WeakMap();
    this._captureTargetPromise = null;
    this._lastTargetCaptureAt = 0;
    this._atspiCooldownUntil = 0;
    this._atspiProbeGeneration = 0;
  }

  async captureTarget({ force = false } = {}) {
    if (this.platform === "darwin") return;
    if (!force) {
      if (this._captureTargetPromise) return this._captureTargetPromise;
      if (
        this.lastTarget !== null &&
        this.now() - this._lastTargetCaptureAt < TARGET_CAPTURE_FRESHNESS_MS
      ) {
        return;
      }
    }
    this.lastTarget = null;
    const probe = this._probeTarget();
    this._captureTargetPromise = probe;
    const target = await probe;
    // A newer toggle press may have started its own probe while this one ran;
    // only the latest probe's result may land in lastTarget.
    if (this._captureTargetPromise === probe) {
      this.lastTarget = target;
      this._lastTargetCaptureAt = this.now();
      this._captureTargetPromise = null;
    }
  }

  async _probeTarget() {
    if (this.platform === "win32") {
      const binary = this.clipboardManager.resolveWindowsFastPasteBinary();
      if (!binary) return null;
      const result = await runSpawn(binary, ["--detect-only"], { timeout: 700 });
      const match = result.stdout.match(/TARGET\s+(\S+)/);
      if (!result.success || !match) return null;
      const target = {
        kind: "win-hwnd",
        id: match[1],
        windowClass: result.stdout.match(/^WINDOW_CLASS (.+)$/m)?.[1]?.trim() || null,
        exeName: result.stdout.match(/^EXE_NAME (.+)$/m)?.[1]?.trim() || null,
        isTerminal: /^IS_TERMINAL true$/m.test(result.stdout),
      };
      const title = result.stdout.match(/^WINDOW_TITLE (.+)$/m)?.[1]?.trim();
      if (title) this._targetTitles.set(target, title);
      return target;
    }
    if (this.platform === "linux") {
      return this._getLinuxTarget();
    }
    return null;
  }

  // The Windows foreground window captured at record start, for the paste path
  // to restore before Ctrl+V lands (#859). Waits out an in-flight probe for the
  // same reason captureSelectedText does: the stop-press probe can still be
  // running when fast transcription reaches the paste. Carries the window's
  // identity so the paste can judge whether restoring it makes sense.
  async getWinTarget() {
    while (this._captureTargetPromise) {
      await this._captureTargetPromise;
    }
    return this.lastTarget?.kind === "win-hwnd" ? this.lastTarget : null;
  }

  // The dictation target as the Tone & Style classifier reads it: the app's
  // identity, its window title and, for a macOS browser page, the URL's host.
  // Titles stay in the main process; only the resulting category leaves it.
  async getTargetAppContext() {
    if (this.platform === "darwin") {
      const pid = this.textEditMonitor?.lastTargetPid;
      const context = pid ? await this.textEditMonitor.getAppContext(pid) : null;
      if (!context) return null;
      return {
        appSignature: `${context.appName || ""} ${context.bundleId || ""}`.trim(),
        windowTitle: context.windowTitle,
        urlHost: context.urlHost,
      };
    }
    while (this._captureTargetPromise) {
      await this._captureTargetPromise;
    }
    const target = this.lastTarget;
    if (!target) return null;
    return {
      appSignature:
        target.kind === "atspi-pid"
          ? await this._readTargetNames(target.id)
          : this._targetSignature(target),
      windowTitle: this._targetTitles.get(target) ?? (await this._readWindowTitle(target)),
    };
  }

  // X11 and KDE titles are read on demand rather than at capture, which also
  // runs before every paste.
  async _readWindowTitle(target) {
    const command = { "x11-window": "xdotool", "kde-window": "kdotool" }[target.kind];
    if (!command) return null;
    const result = await runFile(command, ["getwindowname", target.id], { timeout: 500 });
    return (result.success && result.stdout.trim()) || null;
  }

  // "<bundle name> <executable name>" for a pid — "Visual Studio Code Code" on
  // macOS, the bare comm name on Linux — or "" when the pid cannot be read.
  async _readTargetNames(pid) {
    const executablePath = await this._readExecutablePath(pid);
    if (!executablePath) return "";
    // Match the bundle and executable names, not the whole path, so a directory
    // name can't read as a terminal signature.
    const bundleName = executablePath.match(/\/([^/]+)\.app\//)?.[1] ?? "";
    const executableName = executablePath.split("/").pop() ?? "";
    return `${bundleName} ${executableName}`.trim();
  }

  async _readExecutablePath(pid) {
    const result = await runSpawn("ps", ["-p", String(pid), "-o", "comm="], { timeout: 500 });
    return result.success ? result.stdout.trim() : "";
  }

  async _getLinuxTarget() {
    // On native Wayland, xdotool can report a stale XWayland window. Prefer
    // AT-SPI when available so the target and selected text come from the
    // compositor's actual focused accessibility object.
    const isWayland = this.clipboardManager._isWayland?.() === true;
    if (isWayland) {
      const atspiTarget = await this._getLinuxAtspiTarget();
      if (atspiTarget) return atspiTarget;
    }

    if (this.clipboardManager.commandExists("xdotool") && process.env.DISPLAY) {
      const result = await runFile("xdotool", ["getactivewindow"], { timeout: 500 });
      const id = result.stdout.trim();
      if (result.success && id) {
        const classResult = await runFile("xdotool", ["getwindowclassname", id], { timeout: 500 });
        return {
          kind: "x11-window",
          id,
          windowClass: classResult.success ? classResult.stdout.trim().toLowerCase() : null,
        };
      }
    }

    if (this.clipboardManager.commandExists("kdotool")) {
      const result = await runFile("kdotool", ["getactivewindow"], { timeout: 500 });
      const id = result.stdout.trim();
      if (result.success && id) {
        return {
          kind: "kde-window",
          id,
          windowClass: this.clipboardManager._detectKdeWindowClass?.() || null,
        };
      }
    }

    if (this.clipboardManager.commandExists("hyprctl")) {
      const result = await runFile("hyprctl", ["activewindow", "-j"], { timeout: 500 });
      if (result.success) {
        try {
          const active = JSON.parse(result.stdout);
          if (active.address) {
            const target = {
              kind: "hyprland-window",
              id: active.address,
              windowClass: typeof active.class === "string" ? active.class.toLowerCase() : null,
              pid: Number.isInteger(active.pid) && active.pid > 0 ? active.pid : null,
            };
            if (typeof active.title === "string") this._targetTitles.set(target, active.title);
            return target;
          }
        } catch {}
      }
    }

    return isWayland ? null : this._getLinuxAtspiTarget();
  }

  async _getLinuxAtspiTarget() {
    if (this.now() < this._atspiCooldownUntil) return null;
    const binary = this.clipboardManager.resolveLinuxFastPasteBinary();
    if (!binary) return null;
    const generation = ++this._atspiProbeGeneration;
    const result = await runSpawn(binary, ["--atspi-target"], {
      timeout: ATSPI_TARGET_TIMEOUT_MS,
    });
    if (result.timedOut && generation === this._atspiProbeGeneration) {
      this._atspiCooldownUntil = this.now() + ATSPI_COOLDOWN_MS;
      debugLogger.warn("AT-SPI target probe timed out", { cooldownMs: ATSPI_COOLDOWN_MS });
    }
    const match = result.stdout.match(/^TARGET\s+ATSPI\s+(\d+)$/m);
    if (!result.success || !match) return null;
    const target = { kind: "atspi-pid", id: match[1] };
    const title = result.stdout.match(/^WINDOW_TITLE_B64 ([A-Za-z0-9+/=]+)$/m)?.[1];
    if (title) this._targetTitles.set(target, Buffer.from(title, "base64").toString("utf8"));
    return target;
  }

  _targetSignature(target) {
    return `${target?.exeName || ""} ${target?.windowClass || ""} ${target?.appName || ""}`.trim();
  }
}

module.exports = SelectionManager;
