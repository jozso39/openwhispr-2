// Runs the dictation speech gate's measurement (localSpeechGate.js) in the
// ONNX worker with the Silero VAD model the diarization models ship. The
// renderer asks for it at every dictation stop (measure-dictation-speech) and
// warms it when a recording starts, so the model is loaded by the time the
// recording ends. Without the model the gate fails open: the renderer falls
// back to the energy gate, and this logs a warning once with the paths tried.
const fs = require("fs");
const path = require("path");
const debugLogger = require("./debugLogger");
const { getModelsDirForService } = require("./modelDirUtils");
const { getDevDiarizationModelsDir } = require("./diarizationModelsDir");
const onnxWorkerClient = require("./onnxWorkerClient");
const { SILERO_VAD_MODEL_FILE } = require("../constants/speakerDetection.json");

// Dictations come in bursts; between them the worker may exit.
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;

class DictationSpeechDetector {
  constructor() {
    this.loadPromise = null;
    this.loadedGeneration = null;
    this.operationQueue = Promise.resolve();
    this.idleTimer = null;
    this.warnedMissing = false;
  }

  // Packaged builds ship the model; dev has it after
  // `npm run download:diarization-models`; the app's download lands in the cache.
  getCandidatePaths() {
    const candidates = [];
    if (process.resourcesPath) {
      candidates.push(
        path.join(process.resourcesPath, "bin", "diarization-models", SILERO_VAD_MODEL_FILE)
      );
    }
    candidates.push(path.join(getDevDiarizationModelsDir(), SILERO_VAD_MODEL_FILE));
    candidates.push(path.join(getModelsDirForService("diarization"), SILERO_VAD_MODEL_FILE));
    return candidates;
  }

  getModelPath() {
    const candidates = this.getCandidatePaths();
    const found = candidates.find((candidate) => fs.existsSync(candidate)) || null;
    if (!found && !this.warnedMissing) {
      this.warnedMissing = true;
      debugLogger.warn(
        "Dictation speech gate: Silero VAD model not found, falling back to the energy gate",
        { tried: candidates },
        "audio"
      );
    }
    return found;
  }

  _ensureLoaded(modelPath) {
    if (this.loadPromise && this.loadedGeneration === onnxWorkerClient.generation) {
      return this.loadPromise;
    }
    this.loadedGeneration = onnxWorkerClient.generation;
    this.loadPromise = onnxWorkerClient.request("vad.load", { modelPath }).catch((error) => {
      this.loadPromise = null;
      throw error;
    });
    return this.loadPromise;
  }

  _enqueue(operation) {
    const result = this.operationQueue.then(operation);
    this.operationQueue = result.catch(() => {});
    return result;
  }

  _armIdleTimer() {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      this.unload().catch((error) =>
        debugLogger.warn("Dictation speech detector unload failed", { error: error?.message })
      );
    }, IDLE_TIMEOUT_MS);
    this.idleTimer.unref?.();
  }

  // Loads the model ahead of the measurement; never throws.
  warm() {
    const modelPath = this.getModelPath();
    if (!modelPath) return Promise.resolve({ available: false });
    return this._enqueue(async () => {
      try {
        const startedAt = Date.now();
        await this._ensureLoaded(modelPath);
        return { available: true, loadMs: Date.now() - startedAt };
      } catch (error) {
        debugLogger.warn("Dictation speech detector failed to load", { error: error?.message });
        return { available: false, error: error?.message };
      } finally {
        this._armIdleTimer();
      }
    });
  }

  // 16 kHz mono PCM16 in, the gate's measurement out; `{ error }` whenever it
  // cannot measure, so the recording goes through.
  measure(pcm, options = {}) {
    const pcmBuffer =
      pcm instanceof ArrayBuffer
        ? pcm
        : ArrayBuffer.isView(pcm)
          ? pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength)
          : null;
    if (!pcmBuffer || pcmBuffer.byteLength % 2) return Promise.resolve({ error: "invalid_pcm" });
    const modelPath = this.getModelPath();
    if (!modelPath) return Promise.resolve({ error: "model_missing" });
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    return this._enqueue(async () => {
      try {
        const startedAt = Date.now();
        await this._ensureLoaded(modelPath);
        const loadedAt = Date.now();
        const startCueMs = Number.isFinite(options?.startCueMs) ? options.startCueMs : null;
        const result = await onnxWorkerClient.request("vad.measure", {
          samplesBuffer: pcmBuffer,
          startCueMs,
        });
        return { ...result, loadMs: loadedAt - startedAt, measureMs: Date.now() - loadedAt };
      } catch (error) {
        debugLogger.warn("Dictation speech detector failed", { error: error?.message }, "audio");
        return { error: error?.message || "measure_failed" };
      } finally {
        this._armIdleTimer();
      }
    });
  }

  unload() {
    return this._enqueue(async () => {
      try {
        if (this.loadPromise) await onnxWorkerClient.request("vad.unload", {});
      } finally {
        this.loadPromise = null;
        this.loadedGeneration = null;
        await onnxWorkerClient.releaseIfIdle();
      }
    });
  }
}

module.exports = new DictationSpeechDetector();
module.exports.DictationSpeechDetector = DictationSpeechDetector;
