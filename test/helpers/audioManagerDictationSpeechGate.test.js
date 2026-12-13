const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

// The dictation speech gate decides before any speech or cleanup model runs:
// an ignored recording reaches no model, is not pasted and ends with no error.
// Its audio is kept as a discarded history entry tagged SILENCE_GATE, under the
// normal retention settings, so it can be found and used as a gate fixture.

const RECORDING = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/webm" });
const LOCAL_WHISPER = {
  useLocalWhisper: true,
  localTranscriptionProvider: "whisper",
  whisperModel: "base",
  preferredLanguage: "cs",
  customDictionary: [],
};
const KEEP_AUDIO = { dataRetentionEnabled: true, audioRetentionDays: 30 };
const pcm = (seconds) => new Int16Array(Math.round(seconds * 16000));

async function setup(t, { measure, settings = LOCAL_WHISPER } = {}) {
  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-dictation-speech-gate-test-",
    settingsKey: "__dictationSpeechGateSettings",
    settings,
    mockModules: {
      "/services/SyncService.js": "export const syncService = { debouncedPush() {} };",
    },
  });
  const calls = {
    measured: [],
    transcribed: 0,
    completed: [],
    errors: [],
    noAudio: 0,
    saved: 0,
    rows: [],
    audio: [],
  };
  window.electronAPI.saveTranscription = async (text, rawText, options) => {
    calls.rows.push({ text, rawText, ...options });
    return { id: calls.rows.length };
  };
  window.electronAPI.saveTranscriptionAudio = async (id, buffer, metadata) => {
    calls.audio.push({ id, bytes: buffer.byteLength, ...metadata });
    return { success: true };
  };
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

// The ignored recording is saved in the background, after the pill settles.
async function settledSaves(calls, count) {
  for (let i = 0; i < 50 && calls.audio.length < count; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("a recording without speech reaches no model, ends ignored and keeps its audio", async (t) => {
  const { manager, calls } = await setup(t, {
    settings: { ...LOCAL_WHISPER, ...KEEP_AUDIO },
    measure: () => ({ durationMs: 2000, speechMs: 0, segments: 0, gain: 1 }),
  });
  manager.lastAudioBlob = RECORDING;
  manager.lastAudioMetadata = { durationMs: 2000 };

  await manager.processAudio(RECORDING, {
    durationSeconds: 2,
    speechGatePcm: pcm(2),
    analyticsOccurredAt: "2026-12-12T10:00:00.000Z",
  });
  await settledSaves(calls, 1);

  assert.deepEqual(calls.measured, [32000]);
  assert.equal(calls.transcribed, 0);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
  assert.deepEqual(calls.errors, []);
  assert.equal(calls.noAudio, 0);
  assert.equal(calls.saved, 0);
  assert.equal(manager.isProcessing, false);
  assert.equal(calls.rows.length, 1);
  const row = calls.rows[0];
  assert.equal(row.text, "");
  assert.equal(row.status, "discarded");
  assert.equal(row.errorCode, "SILENCE_GATE");
  assert.equal(row.analyticsOccurredAt, "2026-12-12T10:00:00.000Z");
  assert.deepEqual(JSON.parse(row.errorMessage), {
    rule: "too_little_speech",
    durationMs: 2000,
    speechMs: 0,
    minRecordingMs: 250,
    minSpeechMs: 224,
  });
  assert.deepEqual(calls.audio, [
    { id: 1, bytes: RECORDING.size, durationMs: 2000, provider: null, model: null },
  ]);
  // Nothing of this recording carries over to the next dictation's entry.
  assert.equal(manager.lastAudioBlob, null);
  assert.equal(manager.lastAudioMetadata, null);
});

test("an ignored recording is not kept when history or audio retention is off", async (t) => {
  for (const retention of [
    { dataRetentionEnabled: false, audioRetentionDays: 30 },
    { dataRetentionEnabled: true, audioRetentionDays: 0 },
  ]) {
    const { manager, calls } = await setup(t, {
      settings: { ...LOCAL_WHISPER, ...retention },
      measure: () => ({ durationMs: 2000, speechMs: 0, segments: 0, gain: 1 }),
    });
    manager.lastAudioBlob = RECORDING;

    await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });
    await settledSaves(calls, 1);

    assert.equal(calls.completed[0]?.ignored, true);
    assert.deepEqual(calls.rows, []);
    assert.equal(manager.lastAudioBlob, null);
  }
});

test("a tap of the hotkey is ignored without running the detector", async (t) => {
  const { manager, calls } = await setup(t, {
    settings: { ...LOCAL_WHISPER, ...KEEP_AUDIO },
    measure: () => assert.fail("too short to measure"),
  });

  await manager.processAudio(RECORDING, { durationSeconds: 0.2, speechGatePcm: pcm(0.2) });
  await settledSaves(calls, 1);

  assert.deepEqual(calls.measured, []);
  assert.equal(calls.transcribed, 0);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
  assert.deepEqual(JSON.parse(calls.rows[0].errorMessage), {
    rule: "too_short",
    durationMs: 200,
    speechMs: null,
    minRecordingMs: 250,
    minSpeechMs: 224,
  });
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

// Without the model the energy gate still skips a silent recording; that ends
// as quietly as the speech gate's own ignore and keeps the audio.
test("without the detector, a recording the energy gate skips ends quietly and is kept", async (t) => {
  const { manager, calls } = await setup(t, { settings: { ...LOCAL_WHISPER, ...KEEP_AUDIO } });
  manager._localSpeechGateState = {
    windowCount: 40,
    peakRms: 0.0005,
    peakAmplitude: 0.002,
    speechWindowCount: 0,
    maxConsecutiveSpeechWindows: 0,
  };

  await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });
  await settledSaves(calls, 1);

  assert.equal(calls.transcribed, 0);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
  assert.equal(calls.noAudio, 0);
  assert.equal(calls.rows.length, 1);
  assert.equal(calls.rows[0].status, "discarded");
  assert.equal(JSON.parse(calls.rows[0].errorMessage).rule, "energy_silence");
});

// A speech model that writes nothing ends like the gate's ignore: no pill, and
// the recording is kept with the ignored dictations.
test("a recording the model transcribes to nothing ends quietly and is kept", async (t) => {
  const { manager, calls } = await setup(t, {
    settings: { ...LOCAL_WHISPER, ...KEEP_AUDIO },
    measure: () => ({ durationMs: 2000, speechMs: 640, segments: 1, gain: 1 }),
  });
  manager.processWithLocalWhisper = async () => {
    calls.transcribed += 1;
    return { success: true, text: "  ", source: "local" };
  };

  await manager.processAudio(RECORDING, { durationSeconds: 2, speechGatePcm: pcm(2) });
  await settledSaves(calls, 1);

  assert.equal(calls.transcribed, 1);
  assert.deepEqual(calls.completed, [{ success: true, text: "", ignored: true }]);
  assert.equal(calls.rows.length, 1);
  assert.deepEqual(JSON.parse(calls.rows[0].errorMessage), {
    rule: "empty_transcript",
    durationMs: 2000,
    speechMs: 640,
    minRecordingMs: 250,
    minSpeechMs: 224,
  });
});

// The hook marks the start cue as it plays it; the gate is told where in the
// PCM copy that was, and only while cues are on.
test("the start cue's place in the PCM copy reaches the detector", async (t) => {
  for (const [audioCuesEnabled, expected] of [
    [true, [{ startCueMs: 500 }]],
    [false, [{}]],
  ]) {
    const options = [];
    const { manager } = await setup(t, {
      settings: { ...LOCAL_WHISPER, audioCuesEnabled },
      measure: () => ({ durationMs: 2000, speechMs: 640, segments: 1, gain: 1 }),
    });
    const measure = globalThis.window.electronAPI.measureDictationSpeech;
    globalThis.window.electronAPI.measureDictationSpeech = async (buffer, opts) => {
      options.push(opts);
      return measure(buffer);
    };
    manager._batchPcmTap = { capturedSamples: 8000 };
    manager.markStartCue();
    manager._batchPcmTap = null;

    const startCueMs = manager._takeStartCueMs();
    await manager._checkDictationSpeech(pcm(2), startCueMs);

    assert.deepEqual(options, expected, `audioCuesEnabled ${audioCuesEnabled}`);
    // Taken once: the next dictation starts without a mark.
    assert.equal(manager._takeStartCueMs(), null);
  }
});
