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

    const header = ["set", "file", "duration ms", "speech ms", "gain", "decision", "result"];
    const lines = rows.map((row) => [
      row.set,
      row.file,
      String(row.durationMs),
      row.speechMs === null ? "-" : String(row.speechMs),
      row.gain.toFixed(1),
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
          `${DICTATION_GATE.MIN_SEGMENT_MS} ms), model ${modelPath}`,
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
