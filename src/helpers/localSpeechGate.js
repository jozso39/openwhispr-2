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
  // Shorter than this is an accidental tap of the hotkey. Taps, clicks and the
  // cue measured no speech from 250 ms on, and a short word spoken in time
  // with the keys can be shorter than 400 ms.
  MIN_RECORDING_MS: 250,
  // Less speech than this, summed over the detected segments, is ignored. Seven
  // Silero frames: the shortest noise that passed six (a 60 ms fragment of a
  // syllable raised to full scale) measured 192 ms.
  MIN_SPEECH_MS: 224,
  // Silero v4 (sherpa-onnx silero_vad.onnx) takes 512-sample frames at 16 kHz.
  FRAME_SAMPLES: 512,
  // Segmenting as Silero's get_speech_timestamps: a segment opens at a frame
  // at or above SPEECH_PROBABILITY, closes once frames stay under
  // SILENCE_PROBABILITY for MIN_SILENCE_MS, and counts only when it lasted
  // MIN_SEGMENT_MS. Shorter segments are clicks and fragments of a syllable.
  SPEECH_PROBABILITY: 0.5,
  SILENCE_PROBABILITY: 0.35,
  MIN_SILENCE_MS: 100,
  MIN_SEGMENT_MS: 192,
  // The capture runs without gain control, and Silero misses speech that peaks
  // near -45 dBFS. Quiet recordings are raised to this peak before detection
  // (never lowered: a loud tone raised further starts to read as speech), by
  // at most MAX_GAIN. The level raised from is the loudest frame that is not
  // an impulse: a frame with at least IMPULSE_SHARE of its energy in its
  // loudest IMPULSE_MS is a key click or a tap on the desk (clicks measured
  // 0.65 and up, speech 0.27 to 0.41 at the median), so the clicks at press and
  // release cannot hold quiet speech down. The IMPULSE_TAIL_FRAMES after one
  // are its decay and do not set the level either. When every frame is one, the
  // loudest frame sets the level. A frame is raised no further than to FRAME_PEAK_LIMIT
  // (so a click raised with quiet speech stays a click) and a raised sample is
  // kept within [-1, 1].
  TARGET_PEAK: 0.1,
  MAX_GAIN: 31.6,
  IMPULSE_SHARE: 0.6,
  IMPULSE_MS: 8,
  IMPULSE_TAIL_FRAMES: 1,
  FRAME_PEAK_LIMIT: 0.2,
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
  // At a low speaker volume the start cue sits at the level of the room's
  // rumble and no frame of it passes CUE_TONE_SHARE, yet raised by the gain
  // Silero hears it as a syllable. So the gate also looks for the cue where
  // the app played it: from CUE_WINDOW_BEFORE_MS before the moment the hook
  // started it (startCueMs) to CUE_WINDOW_AFTER_MS after, allowing for output
  // and input latency. There it takes the one best match of the cue's two notes
  // as they play (each CUE_NOTE_MS, the second CUE_GAP_MS after the first ends):
  // each note at least CUE_PATTERN_SNR times the power at nearby frequencies,
  // and at least CUE_PATTERN_TURN times its own power while the other note
  // plays. Speech with a steady pitch whose harmonics sit on both notes at once
  // fails the second test. The match's frames are the cue, except a frame where
  // what the cue's notes leave unexplained stands CUE_RESIDUAL_DB over the
  // recording's other frames (their median, everything high-passed at
  // CUE_RESIDUAL_HIGHPASS_HZ to leave out a room's rumble): that is someone
  // speaking over the cue. Silero skips those frames only in a recording the
  // gain raises by CUE_WINDOW_MIN_GAIN or more without them, where the cue was
  // quiet enough to be missed by CUE_TONE_SHARE and raising it makes it a
  // syllable; then it reads the frames after them with a fresh state, since its
  // state holds the cue's onset, which carries into the quiet after it as
  // speech. A loud cue is left to CUE_TONE_SHARE, which keeps a word that
  // starts on it.
  // A word spoken with the cue or right after it is cut short by that skip and
  // fresh state: a short word is heard mostly through Silero's state carrying
  // past it. So the cue is left in, as when there is no mark, when the match or
  // the CUE_OTHER_SOUND_FRAMES after it hold another sound (what the cue's
  // notes leave unexplained, high-passed as above) within CUE_OTHER_SOUND_DB of
  // the cue's own notes at their loudest. An impulse frame is not such a sound:
  // a key click beside the cue would otherwise keep it in. Its decay frame
  // still counts, since a word's first consonant can read as an impulse.
  // Measured on the app's captures: the cue alone reached -6.3 dB, a cough
  // over it -5.2 dB, a quiet word 2.2 dB.
  CUE_NOTE_MS: 90,
  CUE_GAP_MS: 25,
  CUE_WINDOW_BEFORE_MS: 50,
  CUE_WINDOW_AFTER_MS: 800,
  CUE_PATTERN_SNR: 6,
  CUE_PATTERN_TURN: 2,
  CUE_RESIDUAL_DB: 10,
  CUE_RESIDUAL_HIGHPASS_HZ: 300,
  CUE_WINDOW_MIN_GAIN: 4,
  CUE_OTHER_SOUND_DB: -4,
  CUE_OTHER_SOUND_FRAMES: 3,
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
  if (total <= 0) return { note: 0, cue: 0, startCue: 0 };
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
  return {
    note: share(tables.notes),
    cue: share(tables.cues),
    startCue: share(tables.cues.slice(0, 1)),
  };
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

// ---- The start cue where the app played it ----------------------------------
const CUE_BLOCK = 128; // 8 ms steps
const CUE_REFERENCE_OFFSETS_HZ = [-90, -45, 45, 90];

// Running sums of x[n]·e^(-iωn) over 8 ms blocks, so the power at one frequency
// over any run of blocks is one subtraction.
function blockPhasorSums(samples, frequency, firstBlock, lastBlock) {
  const count = lastBlock - firstBlock;
  const re = new Float64Array(count + 1);
  const im = new Float64Array(count + 1);
  const step = (2 * Math.PI * frequency) / DICTATION_GATE.SAMPLE_RATE;
  let sumRe = 0;
  let sumIm = 0;
  for (let block = 0; block < count; block += 1) {
    const start = (firstBlock + block) * CUE_BLOCK;
    for (let n = start; n < start + CUE_BLOCK; n += 1) {
      const value = samples[n] / 0x8000;
      sumRe += value * Math.cos(step * n);
      sumIm -= value * Math.sin(step * n);
    }
    re[block + 1] = sumRe;
    im[block + 1] = sumIm;
  }
  return (from, length) => {
    const r = re[from + length] - re[from];
    const i = im[from + length] - im[from];
    return r * r + i * i;
  };
}

// A second-order Butterworth high-pass of PCM16 samples, scaled to [-1, 1].
function highPass(samples, cutoffHz) {
  const w = Math.tan((Math.PI * cutoffHz) / DICTATION_GATE.SAMPLE_RATE);
  const k = 1 / (1 + Math.SQRT2 * w + w * w);
  const a1 = 2 * (w * w - 1) * k;
  const a2 = (1 - Math.SQRT2 * w + w * w) * k;
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const x = samples[i] / 0x8000;
    const y = k * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

// The span's frames that hold the cue alone (see CUE_RESIDUAL_DB), or none
// when another sound is about as loud as the cue (see CUE_OTHER_SOUND_DB).
function cueOnlyFrames(samples, span) {
  const size = DICTATION_GATE.FRAME_SAMPLES;
  const filtered = highPass(samples, DICTATION_GATE.CUE_RESIDUAL_HIGHPASS_HZ);
  const energies = [];
  for (let start = 0; start + size <= filtered.length; start += size) {
    let energy = 0;
    for (let i = start; i < start + size; i += 1) energy += filtered[i] * filtered[i];
    energies.push(energy);
  }
  const inSpan = span.filter((frame) => frame < energies.length);
  const outside = energies.filter((_, frame) => !inSpan.includes(frame)).sort((a, b) => a - b);
  const floor = outside.length ? outside[Math.floor(outside.length / 2)] : 0;
  const limit = floor * 10 ** (DICTATION_GATE.CUE_RESIDUAL_DB / 10);
  const tables = getCueToneTables();
  const windowed = new Float32Array(size);
  const last = inSpan[inSpan.length - 1];
  const checked = [...inSpan];
  for (let frame = last + 1; frame <= last + DICTATION_GATE.CUE_OTHER_SOUND_FRAMES; frame += 1) {
    if (frame < energies.length) checked.push(frame);
  }
  const { impulses } = frameLevels(samples, 0);
  let cueLevel = 0;
  let otherLevel = 0;
  const unexplained = new Map();
  for (const frame of checked) {
    const share = Math.min(1, cueToneShares(filtered, frame * size, windowed, tables).startCue);
    unexplained.set(frame, energies[frame] * (1 - share));
    if (!impulses[frame]) otherLevel = Math.max(otherLevel, energies[frame] * (1 - share));
    if (inSpan.includes(frame)) cueLevel = Math.max(cueLevel, energies[frame] * share);
  }
  if (otherLevel > cueLevel * 10 ** (DICTATION_GATE.CUE_OTHER_SOUND_DB / 10)) return [];
  return inSpan.filter((frame) => unexplained.get(frame) <= limit);
}

// The frames of the start cue near startCueMs, or [] when it is not there.
export function findStartCueFrames(samples, startCueMs) {
  if (!Number.isFinite(startCueMs)) return [];
  const {
    SAMPLE_RATE,
    FRAME_SAMPLES,
    CUE_NOTES,
    CUE_NOTE_MS,
    CUE_GAP_MS,
    CUE_WINDOW_BEFORE_MS,
    CUE_WINDOW_AFTER_MS,
    CUE_PATTERN_SNR,
    CUE_PATTERN_TURN,
  } = DICTATION_GATE;
  const blocksOf = (ms) => (ms / 1000) * (SAMPLE_RATE / CUE_BLOCK);
  const noteBlocks = Math.floor(blocksOf(CUE_NOTE_MS));
  const secondAfter = Math.round(blocksOf(CUE_NOTE_MS + CUE_GAP_MS));
  const totalBlocks = Math.floor(samples.length / CUE_BLOCK);
  const first = Math.max(0, Math.floor(blocksOf(startCueMs - CUE_WINDOW_BEFORE_MS)));
  const last = Math.min(
    Math.floor(blocksOf(startCueMs + CUE_WINDOW_AFTER_MS)),
    totalBlocks - secondAfter - noteBlocks
  );
  if (last < first) return [];
  const end = last + secondAfter + noteBlocks;
  const powerAt = (frequency) => blockPhasorSums(samples, frequency, first, end);
  const [firstNote, secondNote] = CUE_NOTES[0];
  const note = (frequency) => ({
    power: powerAt(frequency),
    references: CUE_REFERENCE_OFFSETS_HZ.map((offset) => powerAt(frequency + offset)),
  });
  const one = note(firstNote);
  const two = note(secondNote);
  const reference = ({ references }, at) =>
    references.reduce((sum, power) => sum + power(at, noteBlocks), 0) / references.length;
  let best = 0;
  let bestAt = -1;
  for (let at = 0; at <= last - first; at += 1) {
    const p1 = one.power(at, noteBlocks);
    const p2 = two.power(at + secondAfter, noteBlocks);
    const score = Math.min(
      p1 / (reference(one, at) || Number.MIN_VALUE),
      p2 / (reference(two, at + secondAfter) || Number.MIN_VALUE),
      p1 / (one.power(at + secondAfter, noteBlocks) || Number.MIN_VALUE) / CUE_PATTERN_TURN,
      p2 / (two.power(at, noteBlocks) || Number.MIN_VALUE) / CUE_PATTERN_TURN
    );
    if (score > best) {
      best = score;
      bestAt = at;
    }
  }
  if (best < CUE_PATTERN_SNR) return [];
  // From the frame before the first note to the one holding the second note's
  // tail (CUE_NOTE_MS after its start, plus 35 ms of decay and echo).
  const startSample = (first + bestAt) * CUE_BLOCK;
  const endSample = startSample + ((CUE_NOTE_MS * 2 + CUE_GAP_MS + 35) / 1000) * SAMPLE_RATE;
  const span = [];
  for (
    let frame = Math.max(0, Math.floor(startSample / FRAME_SAMPLES) - 1);
    frame <= Math.floor(endSample / FRAME_SAMPLES);
    frame += 1
  ) {
    span.push(frame);
  }
  return cueOnlyFrames(samples, span);
}

// Each frame's peak (scaled to [0, 1]) and whether it is an impulse or one
// of the tailFrames of decay just after one (see IMPULSE_SHARE).
function frameLevels(samples, tailFrames = DICTATION_GATE.IMPULSE_TAIL_FRAMES) {
  const size = DICTATION_GATE.FRAME_SAMPLES;
  const width = (DICTATION_GATE.IMPULSE_MS / 1000) * DICTATION_GATE.SAMPLE_RATE;
  const peaks = [];
  const impulses = [];
  for (let start = 0; start + size <= samples.length; start += size) {
    let peak = 0;
    let total = 0;
    let run = 0;
    let loudest = 0;
    for (let i = 0; i < size; i += 1) {
      const value = samples[start + i] / 0x8000;
      peak = Math.max(peak, Math.abs(value));
      total += value * value;
      run += value * value;
      if (i >= width) run -= (samples[start + i - width] / 0x8000) ** 2;
      loudest = Math.max(loudest, run);
    }
    peaks.push(peak);
    impulses.push(total > 0 && loudest / total >= DICTATION_GATE.IMPULSE_SHARE);
  }
  const tail = tailFrames;
  return {
    peaks,
    impulses: impulses.map((_, frame) =>
      impulses.slice(Math.max(0, frame - tail), frame + 1).some(Boolean)
    ),
  };
}

// The gain that raises the loudest frame Silero reads, impulses aside, to
// TARGET_PEAK.
function detectionGain({ peaks, impulses }, isRead) {
  let level = 0;
  let impulseLevel = 0;
  peaks.forEach((peak, frame) => {
    if (!isRead(frame)) return;
    if (impulses[frame]) impulseLevel = Math.max(impulseLevel, peak);
    else level = Math.max(level, peak);
  });
  if (!level) level = impulseLevel;
  return level > 0
    ? Math.max(1, Math.min(DICTATION_GATE.MAX_GAIN, DICTATION_GATE.TARGET_PEAK / level))
    : 1;
}

// The frames Silero reads, raised to TARGET_PEAK when the recording is quiet.
// Frames marked in `skip` (cue notes) neither set the level nor are read:
// their place in `frames` is null. `startCue` is the frames of the start cue
// found where the app played it, skipped only when the recording without them
// is raised by CUE_WINDOW_MIN_GAIN; `restartAt` is then the frame from which
// Silero reads with a fresh state.
export function prepareSpeechDetectionFrames(samples, skip = [], startCue = []) {
  const size = DICTATION_GATE.FRAME_SAMPLES;
  const levels = frameLevels(samples);
  const skipped = levels.peaks.map((_, frame) => Boolean(skip[frame]));
  let restartAt = -1;
  if (startCue.length) {
    const cue = new Set(startCue);
    const gainWithoutCue = detectionGain(levels, (frame) => !skipped[frame] && !cue.has(frame));
    if (gainWithoutCue >= DICTATION_GATE.CUE_WINDOW_MIN_GAIN) {
      for (const frame of startCue) skipped[frame] = true;
      restartAt = startCue[startCue.length - 1] + 1;
    }
  }
  const gain = detectionGain(levels, (frame) => !skipped[frame]);
  const frames = skipped.map((isSkipped, frame) => {
    if (isSkipped) return null;
    const frameGain = Math.max(
      1,
      Math.min(gain, DICTATION_GATE.FRAME_PEAK_LIMIT / (levels.peaks[frame] || 1))
    );
    const out = new Float32Array(size);
    for (let i = 0; i < size; i += 1) {
      out[i] = Math.max(-1, Math.min(1, (samples[frame * size + i] / 0x8000) * frameGain));
    }
    return out;
  });
  return { frames, gain, skipped: skipped.filter(Boolean).length, restartAt };
}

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
// judged against thresholds tuned later. Rules: too_short and
// too_little_speech (this gate), energy_silence (the energy gate, when Silero
// could not run) and empty_transcript (the gate let it through, the speech
// model wrote nothing).
export function describeDictationGateDecision({ reason, durationMs, speechMs }) {
  return JSON.stringify({
    rule: reason,
    durationMs,
    speechMs: speechMs ?? null,
    minRecordingMs: DICTATION_GATE.MIN_RECORDING_MS,
    minSpeechMs: DICTATION_GATE.MIN_SPEECH_MS,
  });
}

// The decision a History row carries, or null for any other row.
export function readSilenceGateRecord(errorCode, errorMessage) {
  if (errorCode !== SILENCE_GATE_ERROR_CODE || typeof errorMessage !== "string") return null;
  try {
    const record = JSON.parse(errorMessage);
    if (typeof record?.rule !== "string") return null;
    const ms = (value) => (Number.isFinite(value) ? value : null);
    return { rule: record.rule, durationMs: ms(record.durationMs), speechMs: ms(record.speechMs) };
  } catch {
    return null;
  }
}

// Runs the whole measurement with a Silero runner: `createRunner()` returns a
// function from one Float32Array frame to that frame's speech probability,
// carrying the model's recurrent state between calls. Shared by the ONNX worker
// and the fixture harness, so the test measures exactly what the app does.
// startCueMs: where in `samples` the app started playing its start cue, when
// it did (see CUE_WINDOW_*).
export async function measureDictationSpeech(samples, createRunner, { startCueMs = null } = {}) {
  const durationMs = pcm16DurationMs(samples);
  if (durationMs < DICTATION_GATE.MIN_RECORDING_MS || durationMs > DICTATION_GATE.MAX_CHECKED_MS) {
    return { durationMs, speechMs: null, segments: 0, gain: 1, cueFrames: 0, checkedMs: 0 };
  }
  const { frames, gain, skipped, restartAt } = prepareSpeechDetectionFrames(
    samples,
    findCueFrames(samples),
    findStartCueFrames(samples, startCueMs)
  );
  let run = await createRunner();
  const meter = createSpeechMeter();
  // Silero reads until enough finished speech decides the recording, so a long
  // dictation costs about what its first sentence does. Skipped frames count
  // as silence.
  let checkedFrames = 0;
  let restart = restartAt >= 0;
  for (const [index, frame] of frames.entries()) {
    if (meter.closedMs >= DICTATION_GATE.MIN_SPEECH_MS) break;
    if (!frame) {
      meter.push(0);
    } else {
      if (restart && index >= restartAt) {
        run = await createRunner();
        restart = false;
      }
      meter.push(await run(frame));
    }
    checkedFrames += 1;
  }
  return {
    durationMs,
    gain,
    cueFrames: skipped,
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
