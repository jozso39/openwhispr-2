const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");

const TRANSCRIPT = "Nova, this is a long note about the quarterly plan.";

// The STT response (HTTP for BYOK, cloudTranscribe for Cloud) and the OS
// selection capture are stubbed, along with the harness's settings, service
// and endpoint seams. The real processAudio -> provider -> agent route ->
// processAgentCommand -> pipeline catch -> saveFailedTranscription chain runs.
async function runAgentDictation(
  t,
  { sttResponse, settings = {}, electronAPI = {}, onManager = () => {} }
) {
  const originalContext = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = class {
    decodeAudioData() {
      const samples = new Float32Array(8);
      return Promise.resolve({
        sampleRate: 16000,
        numberOfChannels: 1,
        getChannelData: () => samples,
      });
    }
  };
  t.after(() => {
    if (originalContext === undefined) delete globalThis.OfflineAudioContext;
    else globalThis.OfflineAudioContext = originalContext;
  });

  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-failed-agent-route-test-",
    settingsKey: "__failedAgentRouteSettings",
    settings: {
      agentName: "Nova",
      useLocalWhisper: false,
      cloudTranscriptionMode: "byok",
      cloudTranscriptionProvider: "custom",
      cloudTranscriptionBaseUrl: "https://stt.example.com/v1",
      cloudTranscriptionModel: "whisper-1",
      allowLocalFallback: false,
      dataRetentionEnabled: true,
      audioRetentionDays: 0,
      useDictationAgent: true,
      dictationAgentMode: "local",
      dictationAgentModel: "local-model",
      ...settings,
    },
    mockModules: {
      "/services/SyncService.js": "export const syncService = { debouncedPush() {} };",
      "/services/ReasoningService":
        "export default class ReasoningService { static cancelAllRequests() {} static async isAvailable() { return true; } }",
      "/config/prompts": "export const resolvePrompt = () => 'agent prompt';",
    },
  });

  const saved = [];
  const errors = [];
  window.electronAPI = {
    // The OS cannot verify the selection: neither "selected" nor caret/standalone.
    captureSelectedText: async () => ({ status: "error" }),
    saveTranscription: async (...args) => {
      saved.push(args);
      return { id: 1 };
    },
    ...electronAPI,
  };
  if (sttResponse) t.mock.method(globalThis, "fetch", async () => sttResponse());

  const audio = new Blob(["synthetic audio"], { type: "audio/webm" });
  const manager = createManager({
    isProcessing: true,
    voiceAgentRequested: true,
    lastAudioBlob: audio,
    _processingCancellationGeneration: 0,
    _streamingCancellationGeneration: 0,
    _streamingStopPromise: null,
    _activeTranscriptionAbortController: null,
    _localSpeechGateState: null,
    getEffectiveSttLanguage: () => "auto",
    getTranscriptionModel: () => "whisper-1",
    getAPIKey: async () => "test-key",
    getTranscriptionEndpoint: () => "https://stt.example.com/v1/audio/transcriptions",
    getWhisperPrompt: () => null,
    isDictionaryEcho: () => false,
    onStateChange() {},
    onError: (error) => errors.push(error),
  });
  onManager(manager);

  await manager.processAudio(audio);

  return { saved, errors };
}

const sttOk = () => new Response(JSON.stringify({ text: TRANSCRIPT }), { status: 200 });

test("a Cloud upload that never reached the server reaches the pill and History worded", async (t) => {
  const onLine = Object.getOwnPropertyDescriptor(globalThis.navigator, "onLine");
  Object.defineProperty(globalThis.navigator, "onLine", { value: true, configurable: true });
  t.after(() => {
    if (onLine) Object.defineProperty(globalThis.navigator, "onLine", onLine);
    else delete globalThis.navigator.onLine;
  });

  const message = "Couldn't reach OpenWhispr. Check your connection.";
  const { saved, errors } = await runAgentDictation(t, {
    settings: { cloudTranscriptionMode: "openwhispr", isSignedIn: true },
    electronAPI: {
      // What main's cloud-transcribe returns for net::ERR_NAME_NOT_RESOLVED.
      cloudTranscribe: async () => ({
        success: false,
        error: message,
        code: "PROVIDER_UNREACHABLE",
        messageKey: "providerErrors.unreachable",
        messageParams: { provider: "OpenWhispr" },
        technicalDetails: { underlyingError: "net::ERR_NAME_NOT_RESOLVED" },
        surface: "transcription",
      }),
    },
  });

  assert.equal(errors[0]?.code, "PROVIDER_UNREACHABLE");
  assert.equal(errors[0]?.messageKey, "providerErrors.unreachable");
  assert.deepEqual(errors[0]?.messageParams, { provider: "OpenWhispr" });
  assert.equal(saved.length, 1);
  const [, , options] = saved[0];
  assert.equal(options.status, "failed");
  assert.equal(options.errorMessage, message);
  assert.equal(options.errorCode, "PROVIDER_UNREACHABLE");
});

test("a dictation cancelled during the selection edit saves nothing", async (t) => {
  let manager;
  const { saved, errors } = await runAgentDictation(t, {
    sttResponse: sttOk,
    onManager: (created) => {
      manager = created;
    },
    electronAPI: {
      captureSelectedText: async () => {
        manager._processingCancellationGeneration += 1;
        return { status: "error" };
      },
    },
  });

  assert.equal(saved.length, 0);
  assert.equal(errors.length, 0);
});

test("a failure before any transcript exists still saves empty text", async (t) => {
  const { saved, errors } = await runAgentDictation(t, {
    sttResponse: () =>
      new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 }),
  });

  assert.equal(errors[0]?.code, "PROVIDER_UNAVAILABLE", "the STT failure is what is reported");
  assert.equal(errors[0]?.transcript, undefined);
  assert.equal(saved.length, 1, "one history entry is saved");
  const [text, rawText, options] = saved[0];
  assert.equal(text, "");
  assert.equal(rawText, null);
  assert.equal(options.status, "failed");
  assert.equal("clientTranscriptionId" in options, false);
});
