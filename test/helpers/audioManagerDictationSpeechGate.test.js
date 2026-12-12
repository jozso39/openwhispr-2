const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

// The dictation speech gate decides before any speech or cleanup model runs:
// an ignored recording reaches no model, is neither saved nor pasted, and ends
// with no error.

const RECORDING = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" });
const LOCAL_WHISPER = {
  useLocalWhisper: true,
  localTranscriptionProvider: "whisper",
  whisperModel: "base",
  preferredLanguage: "cs",
  customDictionary: [],
};
const pcm = (seconds) => new Int16Array(Math.round(seconds * 16000));

async function setup(t, { measure, settings = LOCAL_WHISPER } = {}) {
  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-dictation-speech-gate-test-",
    settingsKey: "__dictationSpeechGateSettings",
    settings,
  });
  const calls = { measured: [], transcribed: 0, completed: [], errors: [], noAudio: 0, saved: 0 };
  if (measure) {
    window.electronAPI.measureDictationSpeech = async (buffer) => {
      calls.measured.push(buffer.byteLength / 2);
      return measure(buffer);
    };
  } else {
    delete window.electronAPI.measureDictationSpeech;
  }
  const manager = createManager({
    isProcessing: true,
    _localSpeechGateState: null,
    pendingAssistantConversation: null,
    pendingSelectionEdit: null,
    getEffectiveSttLanguage: () => "cs",
    processWithLocalWhisper: async () => {
      calls.transcribed += 1;
      return { success: true, text: "Titulky vytvořil JohnyX", source: "local" };
    },
    processWithLocalParakeet: async () => {
      calls.transcribed += 1;
      return { success: true, text: "hallucination", source: "local" };
    },
    _completeActivationCapture: async () => {},
    _recordDictationCompleted() {},
    _takePendingResultExtras: () => ({}),
    onStateChange: () => {},
    onNoAudio: () => {
      calls.noAudio += 1;
    },
    onError: (report) => calls.errors.push(report),
    onTranscriptionComplete: (result) => calls.completed.push(result),
    saveFailedTranscription: async () => {
      calls.saved += 1;
    },
  });
  return { manager, calls };
}

test("a recording without speech reaches no model and ends ignored", async (t) => {
  const { manager, calls } = await setup(t, {
    measure: () => ({ durationMs: 2000, speechMs: 0, segments: 0, gain: 1 }),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });

  assert.deepEqual(calls.measured, [32000]);
  assert.equal(calls.transcribed, 0);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
  assert.deepEqual(calls.errors, []);
  assert.equal(calls.noAudio, 0);
  assert.equal(calls.saved, 0);
  assert.equal(manager.isProcessing, false);
});

test("a tap of the hotkey is ignored without running the detector", async (t) => {
  const { manager, calls } = await setup(t, {
    measure: () => assert.fail("too short to measure"),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 0.3, speechGatePcm: pcm(0.3) });

  assert.deepEqual(calls.measured, []);
  assert.equal(calls.transcribed, 0);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
});

test("the gate applies to every local engine, Parakeet included", async (t) => {
  const { manager, calls } = await setup(t, {
    settings: { ...LOCAL_WHISPER, localTranscriptionProvider: "nvidia", parakeetModel: "x" },
    measure: () => ({ durationMs: 1500, speechMs: 128, segments: 0, gain: 4 }),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 1.5, speechGatePcm: pcm(1.5) });

  assert.equal(calls.transcribed, 0);
  assert.equal(calls.completed[0]?.ignored, true);
});

test("speech goes to the model, even where the energy gate would skip it", async (t) => {
  const { manager, calls } = await setup(t, {
    measure: () => ({ durationMs: 1200, speechMs: 352, segments: 1, gain: 9.9 }),
  });
  // A quiet word: under every energy threshold of the legacy gate.
  manager._localSpeechGateState = {
    peakRms: 0.001,
    peakAmplitude: 0.004,
    windowCount: 12,
    speechWindowCount: 0,
    consecutiveSpeechWindows: 0,
    maxConsecutiveSpeechWindows: 0,
  };

  await manager.processAudio(RECORDING, { durationSeconds: 1.2, speechGatePcm: pcm(1.2) });

  assert.equal(calls.transcribed, 1);
  assert.equal(calls.completed.length, 1);
  assert.equal(calls.completed[0].ignored, undefined);
  assert.equal(calls.completed[0].text, "Titulky vytvořil JohnyX");
});

test("without the detector the recording goes through, judged by the energy gate as before", async (t) => {
  const { manager, calls } = await setup(t);

  await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });

  assert.equal(calls.transcribed, 1);
  assert.equal(calls.completed[0].ignored, undefined);
});

test("a detector that fails lets the recording through", async (t) => {
  const { manager, calls } = await setup(t, {
    measure: () => ({ error: "model not found" }),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });

  assert.equal(calls.transcribed, 1);
});

test("a recording without PCM is not judged by the speech gate", async (t) => {
  const { manager, calls } = await setup(t, {
    measure: () => assert.fail("no PCM to measure"),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 2 });

  assert.equal(calls.transcribed, 1);
});
