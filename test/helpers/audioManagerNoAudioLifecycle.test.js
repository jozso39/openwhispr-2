const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

const LOCAL_WHISPER_SETTINGS = {
  // A recording that ends quietly is kept under the normal retention settings.
  dataRetentionEnabled: true,
  audioRetentionDays: 30,
  useLocalWhisper: true,
  localTranscriptionProvider: "whisper",
  whisperModel: "base",
  cloudTranscriptionMode: "byok",
  isSignedIn: false,
};

async function loadManagerClass(t, settings = LOCAL_WHISPER_SETTINGS) {
  const { AudioManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-no-audio-lifecycle-test-",
    settingsKey: "__noAudioLifecycleSettings",
    settings,
  });
  return AudioManager;
}

function createManager(AudioManager, failure) {
  const order = [];
  const saved = [];
  const manager = Object.assign(Object.create(AudioManager.prototype), {
    isProcessing: true,
    _localSpeechGateState: null,
    pendingAssistantConversation: null,
    pendingSelectionEdit: null,
    lastAudioBlob: {},
    processWithLocalWhisper: async () => {
      throw failure;
    },
    processWithOpenWhisprCloud: async () => {
      throw failure;
    },
    onStateChange: (state) => order.push(state.isProcessing ? "processing" : "idle"),
    onNoAudio: () => order.push("no-audio"),
    onError: () => order.push("error"),
    saveFailedTranscription: (message, code) => saved.push({ message, code }),
    onTranscriptionComplete: (result) => order.push(result.ignored ? "ignored" : "complete"),
    saveDiscardedTranscription: async (_audio, _seconds, _at, { errorCode, errorMessage }) =>
      saved.push({ code: errorCode, rule: JSON.parse(errorMessage).rule }),
  });
  return { manager, order, saved };
}

// A speech model that finds nothing ends like a dictation the silence gate
// ignored: no pill, and the recording is kept as a discarded row.
test("local silence ends quietly after processing is idle and keeps the recording", async (t) => {
  const AudioManager = await loadManagerClass(t);
  const { manager, order, saved } = createManager(AudioManager, new Error("No audio detected"));

  await manager.processAudio({ size: 256, type: "audio/webm" });

  assert.equal(manager.isProcessing, false);
  assert.deepEqual(order, ["idle", "ignored"]);
  assert.deepEqual(saved, [{ code: "SILENCE_GATE", rule: "empty_transcript" }]);
});

test("dictionary-echo silence keeps the recording but shares the settled outcome", async (t) => {
  const AudioManager = await loadManagerClass(t);
  const { DICTIONARY_ECHO_CODE } = await import("../../src/utils/dictionaryEchoFilter.js");
  const failure = new Error("No audio detected");
  failure.code = DICTIONARY_ECHO_CODE;
  const { manager, order, saved } = createManager(AudioManager, failure);

  await manager.processAudio({ size: 256, type: "audio/webm" });

  // The gate heard speech in it, so it keeps its pill and failed row (#1547).
  assert.deepEqual(order, ["idle", "no-audio"]);
  assert.deepEqual(saved, [{ message: "No audio detected", code: DICTIONARY_ECHO_CODE }]);
});

test("Cloud finding no speech ends quietly and keeps the recording", async (t) => {
  const AudioManager = await loadManagerClass(t, {
    useLocalWhisper: false,
    cloudTranscriptionMode: "openwhispr",
    isSignedIn: true,
    dataRetentionEnabled: true,
    audioRetentionDays: 30,
  });
  // cloud-transcribe's shape for the API's 422 (ipcHandlers.js).
  const failure = Object.assign(new Error("No speech detected in audio"), {
    code: "NO_SPEECH_DETECTED",
  });
  const { manager, order, saved } = createManager(AudioManager, failure);

  await manager.processAudio({ size: 256, type: "audio/webm" });

  assert.deepEqual(order, ["idle", "ignored"]);
  assert.deepEqual(saved, [{ code: "SILENCE_GATE", rule: "empty_transcript" }]);
});
