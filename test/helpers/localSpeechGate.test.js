const test = require("node:test");
const assert = require("node:assert/strict");

test("fails open when no windows were recorded", async () => {
  const { createLocalSpeechGateState, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  assert.deepEqual(getLocalSpeechGateDecision(createLocalSpeechGateState()), {
    skip: false,
    reason: "unavailable",
  });
  assert.deepEqual(getLocalSpeechGateDecision(null), { skip: false, reason: "unavailable" });
});

test("treats near silence as skippable", async () => {
  const { createLocalSpeechGateState, recordLocalSpeechWindow, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  const state = createLocalSpeechGateState();
  recordLocalSpeechWindow(state, 0.0012, 0.01);
  recordLocalSpeechWindow(state, 0.0016, 0.015);
  recordLocalSpeechWindow(state, 0.0014, 0.012);

  assert.deepEqual(getLocalSpeechGateDecision(state), {
    skip: true,
    reason: "silence",
    peakRms: 0.0016,
    peakAmplitude: 0.015,
    windowCount: 3,
    speechWindowCount: 0,
    maxConsecutiveSpeechWindows: 0,
  });
});

test("rejects isolated noise bursts without sustained speech", async () => {
  const { createLocalSpeechGateState, recordLocalSpeechWindow, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  const state = createLocalSpeechGateState();
  // All windows have energy above silence but below speech thresholds
  recordLocalSpeechWindow(state, 0.0025, 0.015);
  recordLocalSpeechWindow(state, 0.0028, 0.018);
  recordLocalSpeechWindow(state, 0.0022, 0.014);

  const decision = getLocalSpeechGateDecision(state);

  assert.equal(decision.skip, true);
  assert.equal(decision.reason, "insufficient_speech");
  assert.equal(decision.peakRms, 0.0028);
  assert.equal(decision.peakAmplitude, 0.018);
  assert.equal(decision.windowCount, 3);
  assert.equal(decision.speechWindowCount, 0);
  assert.equal(decision.maxConsecutiveSpeechWindows, 0);
});

test("allows sustained speech-like energy through", async () => {
  const { createLocalSpeechGateState, recordLocalSpeechWindow, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  const state = createLocalSpeechGateState();
  recordLocalSpeechWindow(state, 0.003, 0.025);
  recordLocalSpeechWindow(state, 0.0056, 0.06);
  recordLocalSpeechWindow(state, 0.0061, 0.065);

  assert.deepEqual(getLocalSpeechGateDecision(state), {
    skip: false,
    reason: "speech_detected",
    peakRms: 0.0061,
    peakAmplitude: 0.065,
    windowCount: 3,
    speechWindowCount: 3,
    maxConsecutiveSpeechWindows: 3,
  });
});

test("measures a PCM16 chunk as one window", async () => {
  const { createLocalSpeechGateState, recordPcm16SpeechWindow, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  const silent = createLocalSpeechGateState();
  recordPcm16SpeechWindow(silent, new Int16Array(800).buffer);
  assert.equal(getLocalSpeechGateDecision(silent).reason, "silence");

  const speech = createLocalSpeechGateState();
  recordPcm16SpeechWindow(speech, new Int16Array([16384, -16384, 16384, -16384]).buffer);
  assert.deepEqual(getLocalSpeechGateDecision(speech), {
    skip: false,
    reason: "speech_detected",
    peakRms: 0.5,
    peakAmplitude: 0.5,
    windowCount: 1,
    speechWindowCount: 1,
    maxConsecutiveSpeechWindows: 1,
  });
});

test("reads a quiet PCM16 chunk at the batch analyser's 8-bit resolution", async () => {
  const { createLocalSpeechGateState, recordPcm16SpeechWindow, getLocalSpeechGateDecision } =
    await import("../../src/helpers/localSpeechGate.js");

  // ±40 is about -58 dBFS. The analyser's byte samples floor every negative
  // sample to -1/128 and every small positive one to 0, so batch measures
  // (1/128)·√½ and never calls this silence.
  const state = createLocalSpeechGateState();
  recordPcm16SpeechWindow(state, new Int16Array([40, -40, 40, -40]).buffer);
  const decision = getLocalSpeechGateDecision(state);

  assert.equal(decision.reason, "insufficient_speech");
  assert.ok(Math.abs(decision.peakRms - 0.0055243) < 1e-6, `peakRms ${decision.peakRms}`);
  assert.equal(decision.peakAmplitude, 0.0078125);
});

// ---- Dictation speech gate ---------------------------------------------------

const loadGate = () => import("../../src/helpers/localSpeechGate.js");
// Silero frames are 32 ms; probabilities per frame.
const frames = (...runs) => runs.flatMap(([probability, count]) => Array(count).fill(probability));

test("counts only speech segments of at least 192 ms", async () => {
  const { measureSpeechMs } = await loadGate();

  // 5 frames = 160 ms: a click or a fragment of a syllable.
  assert.deepEqual(measureSpeechMs(frames([0.1, 10], [0.9, 5], [0.1, 10])), {
    speechMs: 0,
    segments: 0,
  });
  // 6 frames = 192 ms: a short syllable.
  assert.deepEqual(measureSpeechMs(frames([0.1, 10], [0.9, 6], [0.1, 10])), {
    speechMs: 192,
    segments: 1,
  });
});

test("a dip shorter than 100 ms does not split a segment", async () => {
  const { measureSpeechMs } = await loadGate();

  // 4 + 2 + 4 frames: the two quiet frames (64 ms) stay inside one 320 ms segment.
  assert.deepEqual(measureSpeechMs(frames([0.9, 4], [0.1, 2], [0.9, 4], [0.1, 10])), {
    speechMs: 320,
    segments: 1,
  });
  // Frames between the two probability thresholds never close a segment.
  assert.deepEqual(measureSpeechMs(frames([0.9, 4], [0.4, 10], [0.1, 10])), {
    speechMs: 448,
    segments: 1,
  });
});

test("a segment still open at the end of the recording counts", async () => {
  const { measureSpeechMs } = await loadGate();
  assert.deepEqual(measureSpeechMs(frames([0.1, 5], [0.8, 10])), { speechMs: 320, segments: 1 });
});

test("decides ignore for a short recording or too little speech", async () => {
  const { decideDictationGate } = await loadGate();

  assert.deepEqual(decideDictationGate({ durationMs: 249, speechMs: null }), {
    ignore: true,
    reason: "too_short",
    durationMs: 249,
    speechMs: null,
  });
  assert.equal(
    decideDictationGate({ durationMs: 2000, speechMs: 192 }).reason,
    "too_little_speech"
  );
  assert.deepEqual(decideDictationGate({ durationMs: 2000, speechMs: 224 }), {
    ignore: false,
    reason: "speech",
    durationMs: 2000,
    speechMs: 224,
  });
  // Without a measurement the recording goes through.
  assert.deepEqual(decideDictationGate({ durationMs: 2000, speechMs: null }), {
    ignore: false,
    reason: "detector_unavailable",
    durationMs: 2000,
    speechMs: null,
  });
});

test("raises only quiet recordings, by at most 30 dB", async () => {
  const { prepareSpeechDetectionFrames, DICTATION_GATE } = await loadGate();
  const filled = (value) => new Int16Array(DICTATION_GATE.FRAME_SAMPLES * 2 + 100).fill(value);

  const loud = prepareSpeechDetectionFrames(filled(16384));
  assert.equal(loud.gain, 1);
  assert.equal(loud.frames.length, 2, "a partial last frame is dropped");
  assert.equal(loud.frames[0][0], 0.5);

  const quiet = prepareSpeechDetectionFrames(filled(328)); // about -40 dBFS
  assert.ok(Math.abs(quiet.gain - 0.1 / (328 / 32768)) < 1e-9);

  assert.equal(prepareSpeechDetectionFrames(filled(3)).gain, DICTATION_GATE.MAX_GAIN);
  assert.equal(prepareSpeechDetectionFrames(filled(0)).gain, 1);
});

test("measures with a fresh runner per recording and skips what it never checks", async () => {
  const { measureDictationSpeech } = await loadGate();
  let runners = 0;
  const createRunner = () => {
    runners += 1;
    let index = 0;
    return async () => (index++ >= 5 && index <= 15 ? 0.9 : 0.1);
  };

  const oneSecond = new Int16Array(16000).fill(100);
  const first = await measureDictationSpeech(oneSecond, createRunner);
  const second = await measureDictationSpeech(oneSecond, createRunner);
  assert.deepEqual(first, second);
  assert.equal(first.speechMs, 320);
  assert.equal(runners, 2);

  const tap = await measureDictationSpeech(new Int16Array(3200), createRunner);
  assert.equal(tap.speechMs, null);
  assert.equal(runners, 2, "a recording under the minimum never runs the model");
});

test("the gate knows the notes the app's cues play", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const { DICTATION_GATE } = await loadGate();
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "src", "utils", "dictationCues.js"),
    "utf8"
  );
  const notes = (name) =>
    JSON.parse(source.match(new RegExp(`const ${name} = (\\[[^\\]]*\\]);`))[1]);
  assert.deepEqual(DICTATION_GATE.CUE_NOTES, [notes("START_NOTES"), notes("STOP_NOTES")]);
});

test("cue notes are found and left out of detection; other sound is not", async () => {
  const { findCueFrames, prepareSpeechDetectionFrames, measureDictationSpeech, DICTATION_GATE } =
    await loadGate();
  const size = DICTATION_GATE.FRAME_SAMPLES;
  const pcm = new Int16Array(size * 20);
  // Room noise, then a 523.25 Hz note over frames 5 to 7.
  let state = 1;
  for (let i = 0; i < pcm.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    pcm[i] = Math.round(((state / 4294967296) * 2 - 1) * 30);
  }
  for (let i = size * 5; i < size * 8; i += 1) {
    pcm[i] += Math.round(8000 * Math.sin((2 * Math.PI * 523.25 * i) / 16000));
  }

  const cue = findCueFrames(pcm);
  assert.deepEqual(
    cue.flatMap((isCue, index) => (isCue ? [index] : [])),
    [5, 6, 7]
  );

  const { frames, gain } = prepareSpeechDetectionFrames(pcm, cue);
  assert.deepEqual(
    frames.flatMap((frame, index) => (frame ? [] : [index])),
    [5, 6, 7]
  );
  assert.ok(gain > 1, "the cue does not set the peak");

  const seen = [];
  const measured = await measureDictationSpeech(pcm, () => async (frame) => {
    seen.push(frame);
    return 0.9;
  });
  assert.equal(seen.length, 17, "Silero never reads a cue frame");
  assert.equal(measured.cueFrames, 3);

  const noise = pcm.slice(0, size * 4);
  assert.deepEqual(findCueFrames(noise), [false, false, false, false]);
});

test("the start cue is left in when another sound stands beside it, not for a click", async () => {
  const { findStartCueFrames, DICTATION_GATE } = await loadGate();
  const rate = DICTATION_GATE.SAMPLE_RATE;
  const at = (ms) => Math.round((ms / 1000) * rate);
  let state = 7;
  const noise = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
  // 1.2 s of room noise with the start cue at 150 ms: two 90 ms notes, 25 ms
  // apart, marked 50 ms before it plays.
  const build = (extra) => {
    const pcm = new Float64Array(at(1200)).map(() => noise() * 30);
    DICTATION_GATE.CUE_NOTES[0].forEach((frequency, k) => {
      const start = at(150 + k * 115);
      for (let i = 0; i < at(90); i += 1) {
        const envelope = Math.min(1, i / at(15)) * Math.exp((-3 * i) / at(90));
        pcm[start + i] += 1500 * envelope * Math.sin((2 * Math.PI * frequency * i) / rate);
      }
    });
    extra(pcm);
    return Int16Array.from(pcm, (v) => Math.max(-32768, Math.min(32767, Math.round(v))));
  };
  const cueEnd = at(150 + 115 + 90);

  assert.ok(
    findStartCueFrames(
      build(() => {}),
      100
    ).length > 0,
    "the cue alone is skipped"
  );

  // A word right after the cue: 120 ms of voiced sound about as loud as the cue.
  const word = build((pcm) => {
    for (let i = 0; i < at(120); i += 1) {
      const t = i / rate;
      pcm[cueEnd + i] +=
        1200 *
        Math.sin(Math.PI * (i / at(120))) *
        (Math.sin(2 * Math.PI * 180 * t) + 0.6 * Math.sin(2 * Math.PI * 900 * t) + 0.3 * noise());
    }
  });
  assert.deepEqual(findStartCueFrames(word, 100), [], "a word beside the cue keeps it in");

  // A key click there instead: a loud 3 ms burst.
  const click = build((pcm) => {
    for (let i = 0; i < at(3); i += 1) pcm[cueEnd + at(10) + i] += 6000 * noise();
  });
  assert.ok(findStartCueFrames(click, 100).length > 0, "a click beside the cue does not");
});

test("stops reading once finished speech decides the recording", async () => {
  const { measureDictationSpeech, DICTATION_GATE } = await loadGate();
  let calls = 0;
  // Speech over frames 5 to 19 (480 ms), then silence for the rest of 10 s.
  const createRunner = () => {
    let index = 0;
    return async () => {
      calls += 1;
      const frame = index++;
      return frame >= 5 && frame < 20 ? 0.9 : 0.05;
    };
  };
  const tenSeconds = new Int16Array(160000).fill(100);
  const measured = await measureDictationSpeech(tenSeconds, createRunner);
  assert.equal(measured.speechMs, 480);
  // The segment closes once 100 ms of silence follows it, on frame 24.
  assert.equal(calls, 25);
  assert.equal(measured.checkedMs, 800);
  assert.ok(measured.speechMs >= DICTATION_GATE.MIN_SPEECH_MS);
});
