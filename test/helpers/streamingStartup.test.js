const test = require("node:test");
const assert = require("node:assert/strict");
const { loadAudioManager } = require("./harness/audioManager");
const { deferred } = require("./harness/deferred");

function installFakeStreamingAudioGraph(window, { onFrameRef } = {}) {
  class FakeAudioContext {
    constructor() {
      this.state = "running";
      this.sampleRate = 16000;
      this.audioWorklet = {
        addModule: async () => {},
      };
    }
    createMediaStreamSource() {
      return { connect() {}, disconnect() {} };
    }
    createAnalyser() {
      return { fftSize: 2048 };
    }
    async resume() {}
    async close() {
      this.state = "closed";
    }
  }

  class FakeAudioWorkletNode {
    constructor() {
      this.port = {
        onmessage: null,
        postMessage: (msg) => {
          if (msg === "stop") this.port.onmessage?.({ data: "flushed" });
        },
      };
      if (onFrameRef) onFrameRef.current = (pcm) => this.port.onmessage?.({ data: pcm });
    }
    disconnect() {}
  }

  globalThis.AudioContext = FakeAudioContext;
  globalThis.AudioWorkletNode = FakeAudioWorkletNode;
  window.AudioContext = FakeAudioContext;
  window.AudioWorkletNode = FakeAudioWorkletNode;
}

function createFakeStream() {
  return {
    getTracks: () => [{ stop() {} }],
    getAudioTracks: () => [
      {
        label: "Test Mic",
        readyState: "live",
        muted: false,
        getSettings: () => ({ deviceId: "mic-1", sampleRate: 48000, channelCount: 1 }),
        stop() {},
      },
    ],
  };
}

function stubStreamingManager(createManager, overrides = {}) {
  const stream = createFakeStream();
  return createManager({
    sttConfig: { dictation: { mode: "streaming" }, streamingProvider: "gemini" },
    sttConfigGeneration: 0,
    voiceAgentRequested: false,
    translationRequested: false,
    isRecording: false,
    isStreaming: false,
    isProcessing: false,
    streamingStartInProgress: false,
    _streamingStartSettlementWaiters: [],
    _streamingCancellationGeneration: 0,
    _streamingSessionGeneration: 0,
    _activationCaptureGeneration: 0,
    warmupFailureStreak: 0,
    workletModuleLoaded: false,
    cachedMicDeviceId: "mic-1",
    preparedMicCapture: {
      active: false,
      take: async () => ({ stream, constraints: { audio: true }, chunks: [] }),
    },
    micRecovery: { stop() {} },
    isRecordingAllowedByPolicy: () => true,
    _beginActivationCapture: async () => true,
    _takeActivationCapture: () => null,
    _cancelActivationCapture() {},
    _startRecordingSpool: () => ({ addSegment: () => () => {}, finish() {} }),
    _takeRecordingSpool: () => null,
    startStreamingFallbackRecorder() {
      this.streamingFallbackRecorder = { state: "recording", stop() {} };
      return this.streamingFallbackRecorder;
    },
    finishStreamingFallbackSegment: async () => null,
    collectStreamingFallbackAudio: async () => null,
    beginMicRecovery: async () => {},
    getWorkletBlobUrl: () => "blob:worklet",
    cacheMicrophoneDeviceId: async () => {},
    _warmMicDriverIfCold: async () => {},
    _markCaptureStreamReleased() {},
    ...overrides,
  });
}

test("warmed OpenWhispr Cloud Gemini reports recording before WebSocket connect resolves, and buffers opening PCM frames", async (t) => {
  const frameSender = { current: null };
  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-streaming-preview-startup-warm-",
    settingsKey: "__streamingPreviewWarmSettings",
    settings: {
      useLocalWhisper: false,
      cloudTranscriptionMode: "openwhispr",
      isSignedIn: true,
      preferredLanguage: "en",
      toneStyleEnabled: false,
      customPrompts: {},
    },
  });
  installFakeStreamingAudioGraph(window, { onFrameRef: frameSender });

  const events = [];
  const sentFrames = [];
  const connectGate = deferred();
  const noopDispose = () => () => {};

  Object.assign(window.electronAPI, {
    geminiStreamingWarmup: async () => ({
      success: true,
      supportsLivePartials: true,
    }),
    geminiStreamingStart: async () => {
      events.push("ws-start-called");
      await connectGate.promise;
      events.push("ws-start-resolved");
      return { success: true, usedWarmConnection: false, supportsLivePartials: true };
    },
    geminiStreamingSend: (buf) => sentFrames.push(buf),
    geminiStreamingStop: async () => ({ success: true, text: "" }),
    onGeminiPartialTranscript: noopDispose,
    onGeminiFinalTranscript: noopDispose,
    onGeminiError: noopDispose,
    onGeminiSessionEnd: noopDispose,
  });

  const manager = stubStreamingManager(createManager, {
    onStateChange: (state) => events.push({ type: "state", isRecording: state.isRecording }),
  });

  assert.equal(await manager.warmupStreamingConnection({ warmMic: false }), true);

  const startPromise = manager.startStreamingRecording();
  for (let i = 0; i < 10 && !events.includes("ws-start-called"); i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }

  // Before the cold WebSocket handshake finishes, the recording state must
  // already be active, and early audio must wait safely in renderer heldFrames
  // instead of hitting a stale socket.
  assert.deepEqual(events, [{ type: "state", isRecording: true }, "ws-start-called"]);

  const openingFrame = new Int16Array([100, -100, 200, -200]).buffer;
  frameSender.current(openingFrame);
  assert.equal(sentFrames.length, 0, "opening audio waits until the session starts");

  connectGate.resolve();
  assert.equal(await startPromise, true);
  assert.equal(sentFrames.length, 1, "held opening audio flushes into the started session");
  assert.strictEqual(sentFrames[0], openingFrame);
});

test("mid-recording Cloud Gemini socket drop discards partial pre-drop text and uploads full fallback recording without Hosted STT tags", async (t) => {
  const frameSender = { current: null };
  const { window, createManager } = await loadAudioManager(t, {
    cachePrefix: "openwhispr-streaming-preview-startup-mid-drop-",
    settingsKey: "__streamingPreviewMidDropSettings",
    settings: {
      useLocalWhisper: false,
      cloudTranscriptionMode: "openwhispr",
      isSignedIn: true,
      preferredLanguage: "en",
      toneStyleEnabled: false,
      customPrompts: {},
    },
  });
  installFakeStreamingAudioGraph(window, { onFrameRef: frameSender });

  let onFinalListener = null;
  let onErrorListener = null;
  let onSessionEndListener = null;
  let finalizeCalled = false;
  const cloudUploads = [];

  Object.assign(window.electronAPI, {
    geminiStreamingStart: async () => ({
      success: true,
      usedWarmConnection: true,
      supportsLivePartials: true,
    }),
    geminiStreamingSend: () => {},
    geminiStreamingFinalize: async () => {
      finalizeCalled = true;
      return { success: true, text: "First sentence only." };
    },
    geminiStreamingStop: async () => ({ success: true, text: "First sentence only." }),
    onGeminiPartialTranscript: () => () => {},
    onGeminiFinalTranscript: (cb) => {
      onFinalListener = cb;
      return () => {};
    },
    onGeminiError: (cb) => {
      onErrorListener = cb;
      return () => {};
    },
    onGeminiSessionEnd: (cb) => {
      onSessionEndListener = cb;
      return () => {};
    },
    dismissDictationPreview: async () => ({ success: true }),
  });

  const fallbackAudio = new Blob(["full recording including post-drop speech"], {
    type: "audio/webm",
  });
  const completions = [];
  const manager = stubStreamingManager(createManager, {
    collectStreamingFallbackAudio: async () => fallbackAudio,
    processWithOpenWhisprCloud: async (blob, metadata) => {
      cloudUploads.push({ text: await blob.text(), metadata });
      return { text: "First sentence only. Plus everything spoken after drop." };
    },
    onTranscriptionComplete: (res) => completions.push(res),
  });

  assert.equal(await manager.startStreamingRecording(), true);
  // Feed speech energy so the local speech gate treats the capture as non-silent.
  const loudFrame = new Int16Array(1600).fill(6000).buffer;
  for (let i = 0; i < 6; i += 1) frameSender.current(loudFrame);

  // Turn 1 finalizes before the socket drops mid-dictation.
  onFinalListener("First sentence only.");
  onSessionEndListener({ text: "First sentence only." });
  onErrorListener("Gemini WebSocket closed unexpectedly");
  assert.equal(manager._streamingFailoverReason, "stream_no_final");

  assert.equal(await manager.stopStreamingRecording(), true);
  assert.equal(finalizeCalled, false, "failed-over session skips provider finalize");
  assert.equal(cloudUploads.length, 1);
  assert.equal(cloudUploads[0].text, "full recording including post-drop speech");
  assert.equal(
    Object.hasOwn(cloudUploads[0].metadata, "streamingFallbackReason"),
    false,
    "Gemini failover must not attach Hosted STT rollout telemetry tags"
  );
  assert.equal(completions.at(-1)?.text, "First sentence only. Plus everything spoken after drop.");
});
