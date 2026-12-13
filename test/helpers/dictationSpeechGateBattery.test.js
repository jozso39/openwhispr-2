// The independent tester's battery (PR #1) through the real dictation speech
// gate: short words and sentences from the macOS `say` voices in the capture
// conditions a dictation meets, plus non-speech the gate must ignore. Prints,
// on every run, how many words each condition drops and which non-speech
// recordings pass.
//
// It takes minutes, so it runs only when asked: OPENWHISPR_GATE_BATTERY=1
// speaks the words at 280 words a minute (about 2.5 minutes), and
// OPENWHISPR_GATE_BATTERY=full adds 180 and 380 (about three times as long;
// the tester's full set). The voices' audio is generated on this Mac into the
// gitignored test/fixtures/silence-local/say/ (Apple's licence does not cover
// redistributing it), once; later runs reuse it. Without `say` (Linux, CI) the
// battery is skipped with a message.
//
// It fails on any non-speech that passes, and when a condition drops more
// words than its ceiling below, which holds the numbers measured when the
// thresholds were last tuned. Change a ceiling only with the table that
// justifies it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const battery = require("./harness/dictationGateBattery.js");

const ROOT = path.resolve(__dirname, "..", "..");
const SAY_DIR = path.join(ROOT, "test", "fixtures", "silence-local", "say");
const FULL = process.env.OPENWHISPR_GATE_BATTERY === "full";

// Words dropped per condition, at 280 words a minute (the default run), as
// measured with the thresholds in DICTATION_GATE (PR #1, round 2).
const CEILINGS = {
  clean: 8,
  "quiet-30dB": 3,
  "quiet-40dB": 21,
  "quiet-48dB": 123,
  "tight-80ms-margins": 15,
  "hotkey-clicks-6dB": 8,
  "quiet-35dB+hotkey-clicks-6dB": 24,
  "quiet-35dB+hotkey-clicks-20dB": 22,
  "start-cue-then-word": 4,
  "word-starts-on-start-cue": 2,
  "word-starts-on-loud-start-cue": 18,
  "loud-typing-over": 34,
  "fan-under": 9,
  // PR #1, round 3: before the cue was left in when a sound stands beside it,
  // these dropped 87, 53, 24, 2 and 7.
  "quiet-36dB-on-quiet-start-cue": 2,
  "quiet-36dB-100ms-after-quiet-start-cue": 4,
  "quiet-36dB-200ms-after-quiet-start-cue": 9,
  "quiet-36dB-400ms-after-quiet-start-cue": 2,
  "quiet-36dB-mark-without-cue": 5,
  "whispered-word: clean": 0,
  "whispered-word: quiet-30dB": 1,
  "whispered-word: quiet-40dB": 4,
  "whispered-word: quiet-48dB": 9,
  "whispered-word: tight-80ms-margins": 0,
  "whispered-word: hotkey-clicks-6dB": 0,
  "whispered-word: quiet-35dB+hotkey-clicks-6dB": 7,
  "whispered-word: quiet-35dB+hotkey-clicks-20dB": 6,
  "whispered-word: start-cue-then-word": 0,
  "whispered-word: word-starts-on-start-cue": 1,
  "whispered-word: word-starts-on-loud-start-cue": 1,
  "whispered-word: loud-typing-over": 7,
  "whispered-word: fan-under": 0,
  "whispered-word: quiet-36dB-on-quiet-start-cue": 0,
  "whispered-word: quiet-36dB-100ms-after-quiet-start-cue": 2,
  "whispered-word: quiet-36dB-200ms-after-quiet-start-cue": 1,
  "whispered-word: quiet-36dB-400ms-after-quiet-start-cue": 2,
  "whispered-word: quiet-36dB-mark-without-cue": 1,
  "sentence: clean": 0,
  "sentence: quiet-30dB": 0,
  "sentence: quiet-40dB": 1,
  "sentence: quiet-48dB": 7,
  "sentence: tight-80ms-margins": 0,
  "sentence: hotkey-clicks-6dB": 0,
  "sentence: quiet-35dB+hotkey-clicks-6dB": 0,
  "sentence: quiet-35dB+hotkey-clicks-20dB": 0,
  "sentence: start-cue-then-word": 0,
  "sentence: word-starts-on-start-cue": 0,
  "sentence: word-starts-on-loud-start-cue": 0,
  "sentence: loud-typing-over": 1,
  "sentence: fan-under": 0,
  "sentence: quiet-36dB-on-quiet-start-cue": 0,
  "sentence: quiet-36dB-100ms-after-quiet-start-cue": 0,
  "sentence: quiet-36dB-200ms-after-quiet-start-cue": 0,
  "sentence: quiet-36dB-400ms-after-quiet-start-cue": 0,
  "sentence: quiet-36dB-mark-without-cue": 0,
};

function findModel() {
  const candidates = [
    process.env.OPENWHISPR_SILERO_VAD_MODEL,
    path.join(ROOT, "resources", "bin", "diarization-models", "silero_vad.onnx"),
    path.join(os.homedir(), ".cache", "openwhispr", "diarization-models", "silero_vad.onnx"),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
}

const modelPath = findModel();
const skip = !process.env.OPENWHISPR_GATE_BATTERY
  ? "set OPENWHISPR_GATE_BATTERY=1 (or full) to run the tester's battery"
  : !battery.sayAvailable()
    ? "macOS `say` is not available, so the battery's voices can't be generated here"
    : !modelPath
      ? "silero_vad.onnx not found (see dictationSpeechGateFixtures.test.js)"
      : false;

test("dictation speech gate: the tester's battery", { skip, timeout: 30 * 60 * 1000 }, async () => {
  const ort = require("onnxruntime-node");
  const { createSileroRunnerFactory } = require("../../src/helpers/sileroVadRunner.js");
  const { measureDictationSpeech, decideDictationGate, DICTATION_GATE } =
    await import("../../src/helpers/localSpeechGate.js");
  const session = await ort.InferenceSession.create(modelPath);
  const createRunner = createSileroRunnerFactory(ort, session);
  const decide = async (track, startCueMs = 0) => {
    const measured = await measureDictationSpeech(battery.toPcm16(track), createRunner, {
      startCueMs,
    });
    return { ...measured, ...decideDictationGate(measured) };
  };

  fs.mkdirSync(SAY_DIR, { recursive: true });
  const all = battery.utterances(FULL ? {} : { rates: [280] });
  const voices = [];
  const missing = new Set();
  for (const utterance of all) {
    const file = battery.generateUtterance(utterance, SAY_DIR);
    if (file) voices.push({ ...utterance, samples: battery.readWav(file) });
    else missing.add(utterance.voice);
  }
  if (missing.size) {
    console.log(`Skipped utterances of voices this Mac lacks: ${[...missing].join(", ")}`);
  }

  // Speech: every utterance in every condition.
  const dropped = {};
  const totals = {};
  const droppedNames = {};
  let seed = 100;
  let cueMarkSeed = 100000;
  const conditions = [
    ...Object.entries(battery.CONDITIONS).map(([name, build]) => [name, build, false]),
    ...Object.entries(battery.CUE_MARK_CONDITIONS).map(([name, build]) => [name, build, true]),
  ];
  for (const voice of voices) {
    for (const [condition, build, cueMark] of conditions) {
      if (cueMark) cueMarkSeed += 1;
      else seed += 1;
      const key = voice.kind === "word" ? condition : `${voice.kind}: ${condition}`;
      const { track, startCueMs = 0 } = build(voice.samples, cueMark ? cueMarkSeed : seed);
      const result = await decide(track, startCueMs);
      totals[key] = (totals[key] || 0) + 1;
      if (result.ignore) {
        dropped[key] = (dropped[key] || 0) + 1;
        (droppedNames[key] ||= []).push(`${voice.name} (${result.speechMs ?? "-"} ms)`);
      }
    }
  }

  // Non-speech the gate must ignore.
  const accepted = [];
  const nonSpeech = battery.nonSpeech();
  for (const { id, track, startCueMs } of nonSpeech) {
    const result = await decide(track, startCueMs);
    if (!result.ignore) accepted.push(`${id} (${result.speechMs} ms)`);
  }

  const rows = Object.keys(totals).map((key) => [
    key,
    `${dropped[key] || 0} of ${totals[key]}`,
    CEILINGS[key] === undefined ? "-" : String(CEILINGS[key]),
  ]);
  const header = ["condition", "dropped", "ceiling"];
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)));
  const format = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join("  ");
  console.log(
    [
      `Dictation speech gate battery (${FULL ? "full" : "280 wpm"}): min speech ` +
        `${DICTATION_GATE.MIN_SPEECH_MS} ms in Silero segments of at least ` +
        `${DICTATION_GATE.MIN_SEGMENT_MS} ms, recordings of at least ` +
        `${DICTATION_GATE.MIN_RECORDING_MS} ms.`,
      format(header),
      ...rows.map(format),
      `Non-speech passed: ${accepted.length} of ${nonSpeech.length}` +
        (accepted.length ? `: ${accepted.join(", ")}` : "."),
      ...Object.entries(droppedNames).map(([key, names]) => `Dropped, ${key}: ${names.join(", ")}`),
    ].join("\n")
  );

  assert.deepEqual(accepted, [], "non-speech passed the gate");
  if (!FULL && !missing.size) {
    const over = Object.entries(CEILINGS).filter(([key, ceiling]) => (dropped[key] || 0) > ceiling);
    assert.deepEqual(over, [], "conditions dropping more words than their ceiling");
  }
});
