const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

const load = (t) =>
  loadAudioManager(t, {
    cachePrefix: "openwhispr-audio-level-context-",
    settingsKey: "__audioLevelContextSettings",
  });

test("getOrCreateAudioContext recycles a persistent context whose resume hangs", async (t) => {
  const { createManager } = await load(t);
  let closed = 0;
  const wedged = {
    state: "suspended",
    resume: () => new Promise(() => {}),
    close: async () => {
      closed += 1;
    },
  };
  let createdCount = 0;
  const OriginalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = class FreshAudioContext {
    constructor(opts) {
      createdCount += 1;
      this.sampleRate = opts?.sampleRate ?? 16000;
      this.state = "running";
    }
    async resume() {}
    async close() {}
  };
  t.after(() => {
    globalThis.AudioContext = OriginalAudioContext;
  });

  const manager = createManager({
    persistentAudioContext: wedged,
    workletModuleLoaded: true,
  });

  const ctx = await manager.getOrCreateAudioContext();
  assert.notEqual(ctx, wedged);
  assert.equal(ctx.state, "running");
  assert.equal(closed, 1);
  assert.equal(createdCount, 1);
  assert.equal(manager.workletModuleLoaded, false);
});

test("getOrCreateAudioContext recycles an interrupted persistent context", async (t) => {
  const { createManager } = await load(t);
  let closed = 0;
  const interrupted = {
    state: "interrupted",
    resume: async () => {},
    close: async () => {
      closed += 1;
    },
  };
  const OriginalAudioContext = globalThis.AudioContext;
  globalThis.AudioContext = class FreshAudioContext {
    constructor() {
      this.state = "running";
    }
    async resume() {}
    async close() {}
  };
  t.after(() => {
    globalThis.AudioContext = OriginalAudioContext;
  });

  const manager = createManager({
    persistentAudioContext: interrupted,
    workletModuleLoaded: true,
  });

  const ctx = await manager.getOrCreateAudioContext();
  assert.notEqual(ctx, interrupted);
  assert.equal(ctx.state, "running");
  assert.equal(closed, 1);
  assert.equal(manager.workletModuleLoaded, false);
});

test("wakeStalledAudioContext resumes only a suspended or interrupted context", async () => {
  const { wakeStalledAudioContext } = await import("../../src/utils/audioContext.ts");
  const resumed = [];
  const context = (state) => ({ state, resume: async () => resumed.push(state) });

  for (const state of ["running", "suspended", "interrupted", "closed"]) {
    wakeStalledAudioContext(context(state));
  }
  wakeStalledAudioContext(null);

  assert.deepEqual(resumed, ["suspended", "interrupted"]);
});

test("devicechange recycles idle persistentAudioContext without cancelling an in-flight mic open", async (t) => {
  const { AudioManager } = await load(t);
  const listeners = new Map();
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    value: {
      mediaDevices: {
        addEventListener: (event, cb) => listeners.set(event, cb),
        removeEventListener: (event) => listeners.delete(event),
      },
    },
    configurable: true,
  });
  t.after(() => {
    if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
    else delete globalThis.navigator;
  });

  const manager = new AudioManager();

  try {
    let closed = 0;
    let cancelled = 0;
    manager.persistentAudioContext = {
      state: "suspended",
      close: async () => {
        closed += 1;
      },
    };
    manager.workletModuleLoaded = true;
    manager.cancelPreparedMicCapture = () => {
      cancelled += 1;
    };
    // Simulate AirPods A2DP -> HFP firing devicechange mid-acquire.
    manager.preparedMicCapture.pending = Promise.resolve(null);
    listeners.get("devicechange")?.();
    assert.equal(cancelled, 0, "in-flight prepare must not be aborted by Bluetooth profile switch");
    assert.equal(closed, 1, "idle persistent AudioContext should be recycled");
    assert.equal(manager.persistentAudioContext, null);
    assert.equal(manager.workletModuleLoaded, false);

    // Once idle, devicechange still cancels a stale cached prepared capture.
    manager.preparedMicCapture.pending = null;
    listeners.get("devicechange")?.();
    assert.equal(cancelled, 1);
  } finally {
    manager.cleanup();
  }
});
