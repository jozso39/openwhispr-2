const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const DETECTOR = path.resolve("src/helpers/dictationSpeechDetector.js");

// Loads the detector with Electron, the logger and the ONNX worker replaced.
function loadDetector(t, { modelDir }) {
  const warnings = [];
  const requests = [];
  const worker = {
    generation: 0,
    async request(method, payload) {
      requests.push(method);
      if (method === "vad.measure") {
        return { durationMs: 2000, speechMs: 640, segments: 1, gain: 1, cueFrames: 0 };
      }
      return { ok: true, payload };
    },
    async releaseIfIdle() {
      requests.push("releaseIfIdle");
    },
  };
  const stubs = {
    electron: { app: { getPath: () => modelDir, isPackaged: false } },
    "./debugLogger": {
      warn: (message, data) => warnings.push({ message, data }),
      log() {},
      debug() {},
      info() {},
    },
    "./onnxWorkerClient": worker,
    "./modelDirUtils": { getModelsDirForService: () => path.join(modelDir, "cache") },
    "./diarizationModelsDir": { getDevDiarizationModelsDir: () => path.join(modelDir, "dev") },
  };
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename === DETECTOR && request in stubs) return stubs[request];
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[DETECTOR];
  const detector = require(DETECTOR);
  Module._load = originalLoad;
  t.after(() => delete require.cache[DETECTOR]);
  return { detector, warnings, requests, worker };
}

const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dictation-vad-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("without the model it fails open and warns once with the paths it tried", async (t) => {
  const { detector, warnings, requests } = loadDetector(t, { modelDir: tempDir(t) });

  assert.deepEqual(await detector.measure(new ArrayBuffer(64000)), { error: "model_missing" });
  assert.deepEqual(await detector.warm(), { available: false });
  assert.deepEqual(await detector.measure(new ArrayBuffer(64000)), { error: "model_missing" });

  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /falling back to the energy gate/);
  assert.deepEqual(warnings[0].data.tried, detector.getCandidatePaths());
  assert.ok(warnings[0].data.tried.length >= 2);
  assert.deepEqual(requests, [], "the worker is never started");
});

test("loads the model once per worker and measures in the worker", async (t) => {
  const modelDir = tempDir(t);
  fs.mkdirSync(path.join(modelDir, "cache"), { recursive: true });
  fs.writeFileSync(path.join(modelDir, "cache", "silero_vad.onnx"), "");
  const { detector, warnings, requests, worker } = loadDetector(t, { modelDir });

  assert.equal((await detector.warm()).available, true);
  const measured = await detector.measure(new Int16Array(32000));
  assert.equal(measured.speechMs, 640);
  assert.ok(Number.isFinite(measured.loadMs) && Number.isFinite(measured.measureMs));
  assert.deepEqual(requests, ["vad.load", "vad.measure"]);

  // A respawned worker has lost the session: load again.
  worker.generation += 1;
  await detector.measure(new ArrayBuffer(64000));
  assert.deepEqual(requests.slice(2), ["vad.load", "vad.measure"]);

  assert.deepEqual(await detector.measure(new ArrayBuffer(3)), { error: "invalid_pcm" });
  assert.deepEqual(await detector.measure("not audio"), { error: "invalid_pcm" });

  await detector.unload();
  assert.deepEqual(requests.slice(4), ["vad.unload", "releaseIfIdle"]);
  assert.deepEqual(warnings, []);
});
