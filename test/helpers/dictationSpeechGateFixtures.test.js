// Runs recordings through the real dictation speech gate (localSpeechGate.js
// with the Silero model, exactly as the app does before any speech model) and
// fails on any wrong decision. It prints a table: file, duration, speech time
// Silero measured, decision.
//
// Folders:
//   test/fixtures/silence/ignore, .../pass       committed, synthetic (generate.mjs)
//   test/fixtures/silence/known-wrong/<expected> committed cases the gate still
//                                                decides wrongly; listed, never failing
//   test/fixtures/silence-local/ignore, .../pass  your own recordings, gitignored
//
// To add real recordings: drop audio files into test/fixtures/silence-local/
// ignore (nothing said: room silence, typing, a fan, a hotkey tap) or .../pass
// (something said, down to a single word), then run
//   node --import tsx --test test/helpers/dictationSpeechGateFixtures.test.js
// Any format FFmpeg reads works, including the .webm files the app saves
// dictations in; it is decoded to 16 kHz mono as the app captures it. That
// folder is in .gitignore and must stay there: the repository is public, so
// recordings of real people never get committed.
//
// Recording them through the app: dictate as usual. A dictation the gate
// ignores is kept (when History and audio retention are on) as a discarded
// History entry with error code SILENCE_GATE and the measured values in its
// error message; History → Show discarded lists it and its menu opens the .webm
// in the file manager. One the gate let through is an ordinary History entry
// with the same menu.
//
// The saved .webm is Opus, re-encoded from the microphone, while the app judged
// the raw 16 kHz PCM it captured. Very short words can measure less after the
// round trip (a fast "ne" went from 288 ms to 0 ms at 32 kbps), so a file within
// about 300 ms of MIN_SPEECH_MS may be decided differently here than it was live.
//
// Every threshold is in DICTATION_GATE (src/helpers/localSpeechGate.js); change
// it there and re-run this test, which prints the decision table every run.
//
// The Silero model comes from the diarization models: resources/bin/
// diarization-models/silero_vad.onnx (npm run download:diarization-models --
// --output-dir resources/bin/diarization-models), ~/.cache/openwhispr/
// diarization-models, or OPENWHISPR_SILERO_VAD_MODEL.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const FIXTURES = path.join(ROOT, "test", "fixtures");
const AUDIO_EXTENSIONS = new Set([".wav", ".webm", ".m4a", ".mp3", ".ogg", ".flac", ".aiff"]);

function findModel() {
  const candidates = [
    process.env.OPENWHISPR_SILERO_VAD_MODEL,
    path.join(ROOT, "resources", "bin", "diarization-models", "silero_vad.onnx"),
    path.join(os.homedir(), ".cache", "openwhispr", "diarization-models", "silero_vad.onnx"),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
}

// 16 kHz mono PCM16 WAV is read as-is; anything else goes through FFmpeg.
function readPcm16(file) {
  const bytes = fs.readFileSync(file);
  if (path.extname(file).toLowerCase() === ".wav" && isPcm16Mono16k(bytes)) {
    const data = wavData(bytes);
    return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
  }
  const ffmpeg = require("ffmpeg-static");
  const pcm = execFileSync(
    ffmpeg,
    ["-v", "error", "-i", file, "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"],
    { maxBuffer: 256 * 1024 * 1024 }
  );
  return new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
}

function isPcm16Mono16k(bytes) {
  return (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.readUInt16LE(20) === 1 &&
    bytes.readUInt16LE(22) === 1 &&
    bytes.readUInt32LE(24) === 16000 &&
    bytes.readUInt16LE(34) === 16
  );
}

function wavData(bytes) {
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    if (id === "data") return bytes.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  throw new Error("WAV has no data chunk");
}

function listAudio(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => AUDIO_EXTENSIONS.has(path.extname(name).toLowerCase()))
    .sort()
    .map((name) => path.join(dir, name));
}

const SETS = [
  { label: "silence", dir: path.join(FIXTURES, "silence"), enforced: true },
  { label: "silence-local", dir: path.join(FIXTURES, "silence-local"), enforced: true },
  { label: "known-wrong", dir: path.join(FIXTURES, "silence", "known-wrong"), enforced: false },
];

const modelPath = findModel();

test(
  "dictation speech gate decides every fixture recording correctly",
  { skip: modelPath ? false : "silero_vad.onnx not found (see the comment at the top)" },
  async () => {
    const ort = require("onnxruntime-node");
    const { createSileroRunnerFactory } = require("../../src/helpers/sileroVadRunner.js");
    const { measureDictationSpeech, decideDictationGate, DICTATION_GATE } =
      await import("../../src/helpers/localSpeechGate.js");
    const session = await ort.InferenceSession.create(modelPath);
    const createRunner = createSileroRunnerFactory(ort, session);

    const rows = [];
    for (const set of SETS) {
      for (const expected of ["ignore", "pass"]) {
        for (const file of listAudio(path.join(set.dir, expected))) {
          const samples = readPcm16(file);
          const measured = await measureDictationSpeech(samples, createRunner);
          const decision = decideDictationGate(measured);
          const got = decision.ignore ? "ignore" : "pass";
          rows.push({
            set: set.label,
            file: `${expected}/${path.basename(file)}`,
            durationMs: decision.durationMs,
            speechMs: measured.speechMs,
            gain: measured.gain,
            cueFrames: measured.cueFrames ?? 0,
            checkedMs: measured.checkedMs ?? 0,
            decision: `${got} (${decision.reason})`,
            expected,
            wrong: got !== expected,
            enforced: set.enforced,
          });
          // Same audio, same decision.
          const again = decideDictationGate(await measureDictationSpeech(samples, createRunner));
          assert.deepEqual(again, decision, `${file} decided differently on a second run`);
        }
      }
    }

    const header = [
      "set",
      "file",
      "duration ms",
      "speech ms",
      "read ms",
      "gain",
      "cue frames",
      "decision",
      "result",
    ];
    const lines = rows.map((row) => [
      row.set,
      row.file,
      String(row.durationMs),
      row.speechMs === null ? "-" : String(row.speechMs),
      String(row.checkedMs),
      row.gain.toFixed(1),
      String(row.cueFrames),
      row.decision,
      row.wrong ? (row.enforced ? "WRONG" : "known wrong") : "ok",
    ]);
    const widths = header.map((h, i) => Math.max(h.length, ...lines.map((line) => line[i].length)));
    const format = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join("  ");
    const enforced = rows.filter((row) => row.enforced);
    const count = (expected) => enforced.filter((r) => r.expected === expected).length;
    const wrong = (expected) => enforced.filter((r) => r.expected === expected && r.wrong).length;
    console.log(
      [
        `Dictation speech gate: min recording ${DICTATION_GATE.MIN_RECORDING_MS} ms, ` +
          `min speech ${DICTATION_GATE.MIN_SPEECH_MS} ms (Silero segments of at least ` +
          `${DICTATION_GATE.MIN_SEGMENT_MS} ms), model ${modelPath}. ` +
          `Silero stops reading once finished speech reaches the minimum ("read ms"), ` +
          `so a passing file's speech ms is a lower bound.`,
        format(header),
        ...lines.map(format),
        `False accepts (ignore set passed): ${wrong("ignore")} of ${count("ignore")}. ` +
          `False rejects (pass set ignored): ${wrong("pass")} of ${count("pass")}.`,
      ].join("\n")
    );

    const failures = enforced.filter((row) => row.wrong).map((row) => `${row.set}/${row.file}`);
    assert.deepEqual(failures, [], `wrong decisions: ${failures.join(", ")}`);
  }
);

// The app's start and stop cues (dictationCues.js), as a laptop microphone can
// hear them: any level, anywhere near the start, clean or clipped by a small
// speaker into harmonics.
const RATE = 16000;
const seconds = (value) => Math.round(value * RATE);

function cue(frequencies, peakDb, drive) {
  const note = seconds(0.09);
  const gap = seconds(0.025);
  const out = new Float32Array(frequencies.length * (note + gap));
  frequencies.forEach((frequency, k) => {
    for (let i = 0; i < note; i += 1) {
      const envelope = Math.min(1, i / seconds(0.015)) * Math.exp((-3 * i) / note);
      out[k * (note + gap) + i] = envelope * Math.sin((2 * Math.PI * frequency * i) / RATE);
    }
  });
  const shaped = drive ? out.map((v) => Math.tanh(drive * v) / Math.tanh(drive)) : out;
  const peak = shaped.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return shaped.map((v) => (v / peak) * 10 ** (peakDb / 20));
}

function roomNoise(length, seed) {
  let state = seed >>> 0;
  const amplitude = 10 ** (-62 / 20) * Math.sqrt(3);
  return Float32Array.from({ length }, () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return ((state / 4294967296) * 2 - 1) * amplitude;
  });
}

function addAt(target, track, start) {
  for (let i = 0; i < track.length && start + i < target.length; i += 1)
    target[start + i] += track[i];
  return target;
}

const toPcm16 = (track) =>
  Int16Array.from(track, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));

test(
  "the app's own cues never count as speech, and never hide a word next to them",
  { skip: modelPath ? false : "silero_vad.onnx not found (see the comment at the top)" },
  async () => {
    const ort = require("onnxruntime-node");
    const { createSileroRunnerFactory } = require("../../src/helpers/sileroVadRunner.js");
    const { measureDictationSpeech, decideDictationGate } =
      await import("../../src/helpers/localSpeechGate.js");
    const createRunner = createSileroRunnerFactory(
      ort,
      await ort.InferenceSession.create(modelPath)
    );
    const decide = async (track) =>
      decideDictationGate(await measureDictationSpeech(toPcm16(track), createRunner));

    const heardAsSpeech = [];
    let cues = 0;
    for (const peakDb of [-36, -24, -12, -3]) {
      for (const at of [0.02, 0.13, 0.3, 0.57]) {
        for (const drive of [0, 6]) {
          for (const withStop of [false, true]) {
            const track = addAt(
              roomNoise(seconds(2), cues + 1),
              cue([523.25, 659.25], peakDb, drive),
              seconds(at)
            );
            if (withStop) addAt(track, cue([587.33, 440], peakDb, drive), seconds(1.7));
            const decision = await decide(track);
            cues += 1;
            if (!decision.ignore) {
              heardAsSpeech.push(
                `${peakDb} dB at ${at} s, drive ${drive}: ${decision.speechMs} ms`
              );
            }
          }
        }
      }
    }

    const lost = [];
    let words = 0;
    for (const word of ["word-cs-ano", "word-cs-jo", "word-en-no"]) {
      const bytes = fs.readFileSync(path.join(FIXTURES, "silence", "pass", `${word}.wav`));
      const data = wavData(bytes);
      const voice = Float32Array.from(
        new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)),
        (v) => v / 32768
      );
      // The word starts 0.4 s in; the cue ends up to 0.4 s before it or 0.15 s into it.
      for (const peakDb of [-30, -12]) {
        for (const lead of [-0.15, 0, 0.1, 0.25, 0.4]) {
          const sound = cue([523.25, 659.25], peakDb, 0);
          const track = addAt(Float32Array.from(voice), sound, seconds(0.4 - lead) - sound.length);
          const decision = await decide(track);
          words += 1;
          if (decision.ignore) lost.push(`${word}, ${peakDb} dB, cue ending ${lead} s before`);
        }
      }
    }

    console.log(
      `Cues heard as speech: ${heardAsSpeech.length} of ${cues}. ` +
        `Words lost next to a cue: ${lost.length} of ${words}.`
    );
    assert.deepEqual(heardAsSpeech, []);
    assert.deepEqual(lost, []);
  }
);
