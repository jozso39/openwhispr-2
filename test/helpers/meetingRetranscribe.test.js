const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  MeetingRetranscriber,
  oggOpusDurationSeconds,
  segmentsToTurns,
  startFromFileName,
  takeKey,
} = require("../../src/helpers/meetingRetranscribe");
const { pcm16ToWav } = require("../../src/utils/audioUtils");

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const RATE = 16000;
const FILE = "OpenWhisprPlus-Meeting-2026-12-14-09-30-00-n7-abcd1234.ogg";
const START = new Date(2026, 11, 14, 9, 30, 0).getTime();

// Seconds of tone where someone speaks, silence elsewhere.
function wavWithSpeech(totalSeconds, spans) {
  const pcm = Buffer.alloc(totalSeconds * RATE * 2);
  for (const [from, to] of spans) {
    for (let i = Math.floor(from * RATE); i < Math.floor(to * RATE); i += 1) {
      pcm.writeInt16LE(Math.round(Math.sin(i / 7) * 8000), i * 2);
    }
  }
  return pcm16ToWav(pcm, RATE, 1);
}

function setup({
  transcript = [],
  mic = [],
  system = [],
  diarize = null,
  extractCentroids = null,
  similarity = null,
  texts = [],
  files = [FILE],
  starts = null,
  ...extra
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-retranscribe-test-"));
  tempDirs.push(dir);
  const note = { id: 7, transcript: JSON.stringify(transcript), expected_speaker_count: null };
  const writes = [];
  const statuses = [];
  const transcribed = [];
  if (starts) {
    fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ jobs: [], starts }));
  }
  const runner = new MeetingRetranscriber({
    stateFile: path.join(dir, "state.json"),
    backupDir: path.join(dir, "backups"),
    tempDir: dir,
    listNoteAudio: () =>
      files.map((fileName) => ({
        fileName,
        filePath: path.join(dir, fileName),
        durationSeconds: 20,
        recordedAt: START + 20_000,
      })),
    decodeChannel: async (_file, index, out) => {
      fs.writeFileSync(out, wavWithSpeech(20, index === 0 ? mic : system));
    },
    diarize,
    extractCentroids,
    similarity,
    transcribe: async (wav, options) => {
      transcribed.push(options);
      const next = texts.shift();
      return typeof next === "object" ? next : { success: true, text: next ?? "words" };
    },
    readNote: () => note,
    writeTranscript: async (_id, json) => {
      note.transcript = json;
      writes.push(JSON.parse(json));
    },
    onStatus: (status) => statuses.push(status),
    waitMs: 5,
    ...extra,
  });
  return { runner, note, writes, statuses, transcribed, dir };
}

test("file names give the recording's start and a key that survives a move to another note", () => {
  assert.equal(startFromFileName(`/x/${FILE}`), START);
  assert.equal(
    takeKey(`/a/${FILE}`),
    takeKey("/b/OpenWhisprPlus-Meeting-2026-12-14-09-30-00-n9-abcd1234.ogg")
  );
  assert.equal(startFromFileName("/x/other.ogg"), null);
});

test("segments of one speaker close together become one turn", () => {
  assert.deepEqual(
    segmentsToTurns([
      { start: 0, end: 2, speaker: "a" },
      { start: 2.5, end: 4, speaker: "a" },
      { start: 4.2, end: 6, speaker: "b" },
      { start: 9, end: 10, speaker: "a" },
    ]),
    [
      { start: 0, end: 4, speaker: "a" },
      { start: 4.2, end: 6, speaker: "b" },
      { start: 9, end: 10, speaker: "a" },
    ]
  );
});

test("crosstalk goes to the speaker who started last, so no audio is transcribed twice", () => {
  assert.deepEqual(
    segmentsToTurns([
      { start: 0, end: 17, speaker: "a" },
      { start: 10.5, end: 17.5, speaker: "b" },
      { start: 20, end: 28, speaker: "a" },
      { start: 22, end: 22.6, speaker: "b" },
    ]),
    [
      { start: 0, end: 10.5, speaker: "a" },
      { start: 10.5, end: 17.5, speaker: "b" },
      { start: 20, end: 22, speaker: "a" },
      { start: 22, end: 22.6, speaker: "b" },
      { start: 22.6, end: 28, speaker: "a" },
    ]
  );
});

test("an in-room recording is re-transcribed per speaker turn and the live text can be restored", async () => {
  const live = [
    {
      id: "l1",
      text: "hello everyone",
      source: "mic",
      timestamp: START + 1000,
      endTimestamp: START + 3000,
      speaker: "speaker_0",
      speakerName: "Ana",
      speakerNameFromUser: true,
    },
    {
      id: "l2",
      text: "hi",
      source: "mic",
      timestamp: START + 6000,
      endTimestamp: START + 8000,
      speaker: "speaker_1",
    },
  ];
  const { runner, note, writes, statuses } = setup({
    transcript: live,
    mic: [
      [1, 3],
      [6, 8],
    ],
    diarize: async () => ({
      segments: [
        { start: 1, end: 3, speaker: 0 },
        { start: 6, end: 8, speaker: 1 },
      ],
      centroids: new Map(),
    }),
    texts: ["Hello, everyone.", "Hi there."],
    starts: { [takeKey(FILE)]: START },
  });
  assert.equal(runner.queue(7, { provider: "nvidia", model: "m" }).success, true);
  await runner.idle();

  assert.equal(writes.length, 1);
  assert.deepEqual(
    writes[0].map((row) => [row.text, row.speaker, row.speakerName]),
    [
      ["Hello, everyone.", "speaker_0", "Ana"],
      ["Hi there.", "speaker_1", undefined],
    ]
  );
  assert.equal(statuses.at(-1).state, "idle");
  assert.equal(statuses.at(-1).canRestore, true);
  // Progress moves through decoding, diarization and each turn, never back.
  const running = statuses.filter((s) => s.state === "running").map((s) => s.progress);
  assert.ok(
    running.some((p) => p > 0 && p < 0.5),
    `progress ${running}`
  );
  assert.ok(
    running.some((p) => p >= 0.5 && p < 1),
    `progress ${running}`
  );
  assert.deepEqual(
    running,
    [...running].sort((x, y) => x - y)
  );

  assert.equal((await runner.restore(7)).success, true);
  assert.deepEqual(JSON.parse(note.transcript), live);
  assert.equal(runner.getStatus(7).canRestore, false);
});

test("a turn the model hears nothing in is left out instead of failing the job", async () => {
  const { runner, writes } = setup({
    mic: [
      [1, 3],
      [6, 8],
    ],
    texts: [{ success: false, code: "NO_SPEECH_DETECTED" }, "Second turn."],
  });
  runner.queue(7, {});
  await runner.idle();
  assert.deepEqual(
    writes[0].map((row) => row.text),
    ["Second turn."]
  );
});

test("a failed transcription keeps the live transcript and reports the error", async () => {
  const live = [{ text: "live", source: "mic", timestamp: START + 1000 }];
  const { runner, writes } = setup({
    transcript: live,
    mic: [[1, 3]],
    texts: [{ success: false, code: "POLICY_MODEL_BLOCKED", message: "blocked" }],
  });
  runner.queue(7, {});
  await runner.idle();
  assert.equal(writes.length, 0);
  assert.equal(runner.getStatus(7).error, "POLICY");
});

test("on a call a microphone voice that matches a remote voice is echo and dropped", async () => {
  const { runner, writes } = setup({
    mic: [
      [1, 4],
      [10, 12],
    ],
    system: [[1, 5]],
    diarize: async (wav) => {
      const isMic = wav.includes("-mic");
      return {
        segments: isMic
          ? [
              { start: 1, end: 4, speaker: 0 },
              { start: 10, end: 12, speaker: 1 },
            ]
          : [{ start: 1, end: 5, speaker: 0 }],
        centroids: isMic
          ? new Map([
              [0, [1, 0]],
              [1, [0, 1]],
            ])
          : new Map([[0, [0.99, 0.05]]]),
      };
    },
    similarity: (a, b) => a[0] * b[0] + a[1] * b[1],
    // System side first, then the microphone's remaining turn.
    texts: ["Remote speaks.", "I answer."],
  });
  runner.queue(7, {});
  await runner.idle();
  assert.deepEqual(
    writes[0].map((row) => [row.source, row.text, row.speaker]),
    [
      ["system", "Remote speaks.", "speaker_0"],
      ["mic", "I answer.", undefined],
    ]
  );
});

test("a job after 'record more' covers only that session's file", async () => {
  const second = "OpenWhisprPlus-Meeting-2026-12-14-10-30-00-n7-ef567890.ogg";
  const { runner, transcribed } = setup({ files: [FILE, second], mic: [[1, 3]] });
  runner.queue(7, { files: [takeKey(second)] });
  await runner.idle();
  assert.equal(transcribed.length, 1);
  assert.equal(runner.queue(7, { files: ["missing.ogg"] }).error, "NO_AUDIO");
});

test("a queued job survives a restart and its files stay protected", async () => {
  const { runner, dir } = setup({ mic: [[1, 3]] });
  runner.isMeetingRecording = () => true;
  runner.queue(7, {});
  assert.deepEqual(runner.protectedPaths, [path.join(dir, FILE)]);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "state.json"), "utf8"));
  assert.equal(saved.jobs[0].noteId, 7);
  runner.cancel(7);
  assert.deepEqual(runner.protectedPaths, []);
  await runner.idle();
});

test("a meeting whose rows the speaker pass saved in seconds is replaced, not doubled", async () => {
  const live = [
    {
      text: "hello everyone and welcome to the meeting",
      source: "mic",
      timestamp: 1,
      speaker: "speaker_0",
      speakerName: "Ana",
      speakerNameFromUser: true,
    },
    { text: "hi there how are you all doing", source: "mic", timestamp: 6, speaker: "speaker_1" },
  ];
  const { runner, note, writes } = setup({
    transcript: live,
    mic: [
      [1, 3],
      [6, 8],
    ],
    diarize: async () => ({
      segments: [
        { start: 1, end: 3, speaker: 0 },
        { start: 6, end: 8, speaker: 1 },
      ],
      centroids: new Map(),
    }),
    texts: ["Hello, everyone.", "Hi there."],
    starts: { [takeKey(FILE)]: START },
  });
  assert.equal(runner.queue(7, { provider: "nvidia", model: "m" }).success, true);
  await runner.idle();
  assert.deepEqual(
    writes[0].map((row) => [row.text, row.timestamp, row.speakerName]),
    [
      ["Hello, everyone.", 1, "Ana"],
      ["Hi there.", 6, undefined],
    ]
  );
  assert.equal((await runner.restore(7)).success, true);
  assert.deepEqual(JSON.parse(note.transcript), live);
});

test("a speaker's language is the plain code their turns gave; a group or unknown falls back", async () => {
  const answers = ["sk", "cs-or-sk", "unknown"];
  const { runner, transcribed } = setup({
    mic: [
      [1, 4],
      [6, 7],
      [9, 10],
    ],
    diarize: async () => ({
      segments: [
        { start: 1, end: 4, speaker: 0 },
        { start: 6, end: 7, speaker: 1 },
        { start: 9, end: 10, speaker: 1 },
      ],
      centroids: new Map(),
    }),
    detectLanguage: async () => ({ language: answers.shift() }),
    starts: { [takeKey(FILE)]: START },
  });
  runner.queue(7, { provider: "nvidia", model: "m", language: "cs" });
  await runner.idle();
  // Speaker 0 is Slovak; speaker 1 gave only a group and unknown: the meeting's language.
  assert.deepEqual(
    transcribed.map((options) => options.language),
    ["sk", "cs", "cs"]
  );
});

test("a meeting started while a job runs pauses it between turns until the meeting ends", async () => {
  let recording = false;
  const { runner, transcribed } = setup({
    mic: [
      [1, 3],
      [6, 8],
    ],
    diarize: async () => ({
      segments: [
        { start: 1, end: 3, speaker: 0 },
        { start: 6, end: 8, speaker: 1 },
      ],
      centroids: new Map(),
    }),
    texts: [
      { success: true, text: "first" },
      { success: true, text: "second" },
    ],
    isMeetingRecording: () => recording,
    starts: { [takeKey(FILE)]: START },
  });
  const realTranscribe = runner.transcribe;
  runner.transcribe = async (wav, options) => {
    const result = await realTranscribe(wav, options);
    recording = true;
    setTimeout(() => {
      recording = false;
    }, 60);
    return result;
  };
  runner.queue(7, { provider: "nvidia", model: "m" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(transcribed.length, 1);
  await runner.idle();
  assert.equal(transcribed.length, 2);
});

test("an Ogg Opus file's length comes from its last page, less the pre-skip", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ow-ogg-test-"));
  tempDirs.push(dir);
  const page = (granule, body) => {
    const header = Buffer.alloc(27);
    header.write("OggS", 0);
    header.writeBigInt64LE(BigInt(granule), 6);
    return Buffer.concat([header, body]);
  };
  const opusHead = Buffer.alloc(19);
  opusHead.write("OpusHead", 0);
  opusHead.writeUInt16LE(312, 10);
  const file = path.join(dir, "a.ogg");
  fs.writeFileSync(
    file,
    Buffer.concat([
      page(0, opusHead),
      page(48000, Buffer.alloc(500)),
      page(312 + 48000 * 90.5, Buffer.alloc(40)),
    ])
  );
  assert.equal(oggOpusDurationSeconds(file), 90.5);
  fs.writeFileSync(file, "not ogg");
  assert.equal(oggOpusDurationSeconds(file), null);
  assert.equal(oggOpusDurationSeconds(path.join(dir, "missing.ogg")), null);
});
