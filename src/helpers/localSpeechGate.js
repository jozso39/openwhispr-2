// ---- Dictation speech gate ---------------------------------------------------
// One decision, made before any speech model or cleanup model runs, on the
// recording's 16 kHz mono PCM: a dictation that is too short, or in which the
// Silero voice detector hears too little speech, is ignored: no model runs,
// nothing is pasted, and its audio is kept as a discarded History entry tagged
// SILENCE_GATE.
// Speech time comes from Silero rather than energy because energy alone takes
// fans, hum and key clicks for speech and rejects a quiet microphone
// (test/helpers/dictationSpeechGateFixtures.test.js measures both).
// The same samples always give the same decision.
export const DICTATION_GATE = Object.freeze({
  SAMPLE_RATE: 16000,
  // Shorter than this is an accidental tap of the hotkey.
  MIN_RECORDING_MS: 400,
  // Less speech than this, summed over the detected segments, is ignored.
  MIN_SPEECH_MS: 250,
  // Silero v4 (sherpa-onnx silero_vad.onnx) takes 512-sample frames at 16 kHz.
  FRAME_SAMPLES: 512,
  // Segmenting as Silero's get_speech_timestamps: a segment opens at a frame
  // at or above SPEECH_PROBABILITY, closes once frames stay under
  // SILENCE_PROBABILITY for MIN_SILENCE_MS, and counts only when it lasted
  // MIN_SEGMENT_MS. Shorter segments are clicks and fragments of a syllable.
  SPEECH_PROBABILITY: 0.5,
  SILENCE_PROBABILITY: 0.35,
  MIN_SILENCE_MS: 100,
  MIN_SEGMENT_MS: 250,
  // The capture runs without gain control, and Silero misses speech that peaks
  // near -45 dBFS. Quiet recordings are raised to this peak before detection
  // (never lowered: a loud tone raised further starts to read as speech), by
  // at most MAX_GAIN.
  TARGET_PEAK: 0.1,
  MAX_GAIN: 31.6,
  // The app's own start and stop cues (dictationCues.js START_NOTES and
  // STOP_NOTES: two sine notes of 90 ms, 25 ms apart) reach the microphone,
  // and Silero takes the start cue for a syllable. A frame holding at least
  // CUE_TONE_SHARE of its energy within CUE_TONE_BINS bins (31.25 Hz each) of
  // one cue note is that note; a frame next to one holding that share within
  // both notes of the cue is where one note hands over to the other. Silero
  // never reads those frames (its state would carry the cue into the frames
  // after it) and they count as silence. Speech measured at most 0.75 for one
  // note and 0.89 for a note pair.
  CUE_NOTES: Object.freeze([Object.freeze([523.25, 659.25]), Object.freeze([587.33, 440])]),
  CUE_TONE_BINS: 2,
  // A small speaker clips the cue into harmonics, so a note's band covers its
  // first CUE_HARMONICS harmonics.
  CUE_HARMONICS: 3,
  CUE_TONE_SHARE: 0.9,
  // Longer recordings are never checked: they are past any doubt of being a
  // stray press, and the measurement would cost more than it saves.
  MAX_CHECKED_MS: 240000,
});

const FRAME_MS = (DICTATION_GATE.FRAME_SAMPLES / DICTATION_GATE.SAMPLE_RATE) * 1000;

export const pcm16DurationMs = (samples) =>
  ((samples?.length ?? 0) / DICTATION_GATE.SAMPLE_RATE) * 1000;

let cueToneTables = null;

// A Hann window, the DFT rows of every bin near a cue note, and the bins that
// make up each note and each cue.
function getCueToneTables() {
  if (cueToneTables) return cueToneTables;
  const {
    FRAME_SAMPLES: size,
    SAMPLE_RATE,
    CUE_NOTES,
    CUE_TONE_BINS,
    CUE_HARMONICS,
  } = DICTATION_GATE;
  const window = new Float32Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  const binsNear = (frequency) => {
    const bins = new Set();
    for (let harmonic = 1; harmonic <= CUE_HARMONICS; harmonic += 1) {
      const center = Math.round((frequency * harmonic * size) / SAMPLE_RATE);
      for (let bin = center - CUE_TONE_BINS; bin <= center + CUE_TONE_BINS; bin += 1) bins.add(bin);
    }
    return [...bins];
  };
  const notes = CUE_NOTES.flat().map(binsNear);
  const cues = CUE_NOTES.map((cue) => [...new Set(cue.flatMap(binsNear))]);
  const rows = new Map();
  for (const bin of new Set(notes.flat())) {
    const cos = new Float32Array(size);
    const sin = new Float32Array(size);
    for (let i = 0; i < size; i += 1) {
      cos[i] = Math.cos((2 * Math.PI * bin * i) / size);
      sin[i] = Math.sin((2 * Math.PI * bin * i) / size);
    }
    rows.set(bin, { cos, sin });
  }
  cueToneTables = { window, rows, notes, cues };
  return cueToneTables;
}

// The largest share of a frame's windowed energy around one cue note, and
// around both notes of one cue: 1 for a pure cue note.
function cueToneShares(samples, start, windowed, tables) {
  const size = windowed.length;
  let total = 0;
  for (let i = 0; i < size; i += 1) {
    windowed[i] = samples[start + i] * tables.window[i];
    total += windowed[i] * windowed[i];
  }
  if (total <= 0) return { note: 0, cue: 0 };
  const power = new Map();
  for (const [bin, { cos, sin }] of tables.rows) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < size; i += 1) {
      re += windowed[i] * cos[i];
      im += windowed[i] * sin[i];
    }
    power.set(bin, (2 * (re * re + im * im)) / (size * total));
  }
  const share = (groups) =>
    Math.max(...groups.map((bins) => bins.reduce((sum, bin) => sum + power.get(bin), 0)));
  return { note: share(tables.notes), cue: share(tables.cues) };
}

// Which frames, on the grid Silero reads, are one of the app's cue notes.
export function findCueFrames(samples) {
  const size = DICTATION_GATE.FRAME_SAMPLES;
  const tables = getCueToneTables();
  const windowed = new Float32Array(size);
  const shares = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    shares.push(cueToneShares(samples, start, windowed, tables));
  }
  const isCue = shares.map(({ note }) => note >= DICTATION_GATE.CUE_TONE_SHARE);
  for (let changed = true; changed;) {
    changed = false;
    shares.forEach(({ cue }, index) => {
      if (isCue[index] || cue < DICTATION_GATE.CUE_TONE_SHARE) return;
      if (!isCue[index - 1] && !isCue[index + 1]) return;
      isCue[index] = true;
      changed = true;
    });
  }
  return isCue;
}

// The frames Silero reads, raised to TARGET_PEAK when the recording is quiet.
// Frames marked in `skip` (cue notes) neither set the peak nor are returned:
// their place in `frames` is null.
export function prepareSpeechDetectionFrames(samples, skip = []) {
  const size = DICTATION_GATE.FRAME_SAMPLES;
  let peak = 0;
  for (let start = 0; start + size <= samples.length; start += size) {
    if (skip[start / size]) continue;
    for (let i = start; i < start + size; i += 1) peak = Math.max(peak, Math.abs(samples[i]));
  }
  const peakLevel = peak / 0x8000;
  const gain =
    peakLevel > 0
      ? Math.max(1, Math.min(DICTATION_GATE.MAX_GAIN, DICTATION_GATE.TARGET_PEAK / peakLevel))
      : 1;
  const frames = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    if (skip[start / size]) {
      frames.push(null);
      continue;
    }
    const frame = new Float32Array(size);
    for (let i = 0; i < size; i += 1) frame[i] = (samples[start + i] / 0x8000) * gain;
    frames.push(frame);
  }
  return { frames, gain };
}

// Total speech in Silero's per-frame probabilities, in milliseconds.
// Turns Silero's per-frame probabilities into speech time, one frame at a
// time. `closedMs` counts only finished segments, which later frames cannot
// take back, so once it reaches MIN_SPEECH_MS the recording passes whatever
// follows.
export function createSpeechMeter() {
  const { SPEECH_PROBABILITY, SILENCE_PROBABILITY, MIN_SILENCE_MS, MIN_SEGMENT_MS } =
    DICTATION_GATE;
  let speechMs = 0;
  let segments = 0;
  let frames = 0;
  let openedAt = -1;
  let quietSince = -1;
  const close = (end) => {
    const lengthMs = (end - openedAt) * FRAME_MS;
    if (lengthMs >= MIN_SEGMENT_MS) {
      speechMs += lengthMs;
      segments += 1;
    }
    openedAt = -1;
    quietSince = -1;
  };
  return {
    get closedMs() {
      return speechMs;
    },
    push(probability) {
      const index = frames;
      frames += 1;
      if (probability >= SPEECH_PROBABILITY) {
        quietSince = -1;
        if (openedAt < 0) openedAt = index;
        return;
      }
      if (openedAt < 0 || probability >= SILENCE_PROBABILITY) return;
      if (quietSince < 0) quietSince = index;
      if ((index - quietSince) * FRAME_MS >= MIN_SILENCE_MS) close(quietSince);
    },
    finish() {
      if (openedAt >= 0) close(frames);
      return { speechMs: Math.round(speechMs), segments };
    },
  };
}

export function measureSpeechMs(probabilities) {
  const meter = createSpeechMeter();
  for (const probability of probabilities) meter.push(probability);
  return meter.finish();
}

// `speechMs` null means the detector could not run; the recording then goes
// through, so a missing model can never swallow a dictation.
export function decideDictationGate({ durationMs, speechMs }) {
  const measured = { durationMs: Math.round(durationMs), speechMs };
  if (durationMs < DICTATION_GATE.MIN_RECORDING_MS) {
    return { ignore: true, reason: "too_short", ...measured };
  }
  if (speechMs === null || speechMs === undefined) {
    return { ignore: false, reason: "detector_unavailable", ...measured };
  }
  if (speechMs < DICTATION_GATE.MIN_SPEECH_MS) {
    return { ignore: true, reason: "too_little_speech", ...measured };
  }
  return { ignore: false, reason: "speech", ...measured };
}

// History marks a dictation the gate ignored with this error code; its error
// message is describeDictationGateDecision's JSON.
export const SILENCE_GATE_ERROR_CODE = "SILENCE_GATE";

// The record kept with an ignored dictation: the rule that fired, what was
// measured, and the thresholds in force, so a recording ignored today can be
// judged against thresholds tuned later.
export function describeDictationGateDecision({ reason, durationMs, speechMs }) {
  return JSON.stringify({
    rule: reason,
    durationMs,
    speechMs: speechMs ?? null,
    minRecordingMs: DICTATION_GATE.MIN_RECORDING_MS,
    minSpeechMs: DICTATION_GATE.MIN_SPEECH_MS,
  });
}

// Runs the whole measurement with a Silero runner: `createRunner()` returns a
// function from one Float32Array frame to that frame's speech probability,
// carrying the model's recurrent state between calls. Shared by the ONNX worker
// and the fixture harness, so the test measures exactly what the app does.
export async function measureDictationSpeech(samples, createRunner) {
  const durationMs = pcm16DurationMs(samples);
  if (durationMs < DICTATION_GATE.MIN_RECORDING_MS || durationMs > DICTATION_GATE.MAX_CHECKED_MS) {
    return { durationMs, speechMs: null, segments: 0, gain: 1, cueFrames: 0, checkedMs: 0 };
  }
  const cueFrames = findCueFrames(samples);
  const { frames, gain } = prepareSpeechDetectionFrames(samples, cueFrames);
  const run = await createRunner();
  const meter = createSpeechMeter();
  // Silero reads until enough finished speech decides the recording, so a long
  // dictation costs about what its first sentence does.
  let checkedFrames = 0;
  for (const frame of frames) {
    if (meter.closedMs >= DICTATION_GATE.MIN_SPEECH_MS) break;
    meter.push(frame ? await run(frame) : 0);
    checkedFrames += 1;
  }
  return {
    durationMs,
    gain,
    cueFrames: cueFrames.filter(Boolean).length,
    checkedMs: Math.round(checkedFrames * FRAME_MS),
    ...meter.finish(),
  };
}

// ---- Energy gate (live voice drafts and failed-over streams) -----------------
const SILENCE_RMS_THRESHOLD = 0.002;
const SPEECH_WINDOW_RMS_THRESHOLD = 0.003;
const SPEECH_WINDOW_PEAK_THRESHOLD = 0.02;
const STRONG_SPEECH_RMS_THRESHOLD = 0.006;

export const createLocalSpeechGateState = () => ({
  peakRms: 0,
  peakAmplitude: 0,
  windowCount: 0,
  speechWindowCount: 0,
  consecutiveSpeechWindows: 0,
  maxConsecutiveSpeechWindows: 0,
});

export const recordLocalSpeechWindow = (state, rms, peak) => {
  if (!state) {
    return null;
  }

  state.windowCount += 1;
  state.peakRms = Math.max(state.peakRms, rms);
  state.peakAmplitude = Math.max(state.peakAmplitude, peak);

  const isSpeechWindow = rms >= SPEECH_WINDOW_RMS_THRESHOLD && peak >= SPEECH_WINDOW_PEAK_THRESHOLD;
  if (!isSpeechWindow) {
    state.consecutiveSpeechWindows = 0;
    return state;
  }

  state.speechWindowCount += 1;
  state.consecutiveSpeechWindows += 1;
  state.maxConsecutiveSpeechWindows = Math.max(
    state.maxConsecutiveSpeechWindows,
    state.consecutiveSpeechWindows
  );
  return state;
};

// The streaming worklet's PCM16 chunks, quantized to the batch analyser's
// getByteTimeDomainData bytes (floor(128·(1 + x))) so a failed-over recording
// is skipped exactly when batch would skip it. At full resolution a quiet mic
// reads as silence that batch never sees.
export const recordPcm16SpeechWindow = (state, buffer) => {
  const samples = new Int16Array(buffer);
  if (!samples.length) return state;
  let sum = 0;
  let peak = 0;
  for (const sample of samples) {
    const byte = Math.floor(128 * (1 + sample / 0x8000));
    const value = (byte - 128) / 128;
    sum += value * value;
    peak = Math.max(peak, Math.abs(value));
  }
  return recordLocalSpeechWindow(state, Math.sqrt(sum / samples.length), peak);
};

export const getLocalSpeechGateDecision = (state) => {
  if (!state?.windowCount) {
    return { skip: false, reason: "unavailable" };
  }

  const metrics = {
    peakRms: state.peakRms,
    peakAmplitude: state.peakAmplitude,
    windowCount: state.windowCount,
    speechWindowCount: state.speechWindowCount,
    maxConsecutiveSpeechWindows: state.maxConsecutiveSpeechWindows,
  };

  if (state.peakRms < SILENCE_RMS_THRESHOLD) {
    return { skip: true, reason: "silence", ...metrics };
  }

  const hasSpeech = state.speechWindowCount >= 1 || state.peakRms >= STRONG_SPEECH_RMS_THRESHOLD;

  if (!hasSpeech) {
    return { skip: true, reason: "insufficient_speech", ...metrics };
  }

  return { skip: false, reason: "speech_detected", ...metrics };
};
