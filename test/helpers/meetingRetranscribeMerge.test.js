const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildRetranscribedTranscript,
  dropMicEchoTurns,
  refineTakeStart,
  splitTurnsAtLocks,
} = require("../../src/helpers/meetingRetranscribeMerge");

const T0 = 1_765_000_000_000;
const at = (seconds) => T0 + seconds * 1000;
const cosine = (a, b) => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
};

const take = (turns, extra = {}) => ({ startedAtMs: T0, durationMs: 60_000, turns, ...extra });

test("replaces only the rows inside the recording and keeps an earlier session's", () => {
  const earlier = {
    text: "from last week",
    source: "mic",
    timestamp: at(-3600),
    speaker: "speaker_0",
  };
  const live = { text: "hello there", source: "mic", timestamp: at(1), speaker: "speaker_0" };
  const { rows, replacedRows } = buildRetranscribedTranscript({
    oldRows: [earlier, live],
    takes: [take([{ channel: "mic", cluster: "a", start: 1, end: 3, text: "Hello there." }])],
  });
  assert.deepEqual(replacedRows, [live]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0], earlier);
  assert.equal(rows[1].text, "Hello there.");
  assert.equal(rows[1].timestamp, at(1));
  assert.equal(rows[1].endTimestamp, at(3));
  assert.equal(rows[1].recordingStartTimestamp, T0);
});

test("a voice whose speech sat on a named speaker's rows keeps that id and name", () => {
  const oldRows = [
    {
      text: "one two three four five",
      source: "mic",
      timestamp: at(0),
      endTimestamp: at(5),
      speaker: "speaker_3",
      speakerName: "Ana",
      speakerNameFromUser: true,
    },
    {
      text: "six seven eight",
      source: "mic",
      timestamp: at(6),
      endTimestamp: at(9),
      speaker: "speaker_4",
    },
  ];
  const { rows, newSpeakerIds } = buildRetranscribedTranscript({
    oldRows,
    takes: [
      take([
        { channel: "mic", cluster: "x", start: 0, end: 5, text: "One two three four five." },
        { channel: "mic", cluster: "y", start: 6, end: 9, text: "Six seven eight." },
      ]),
    ],
    speakerIndexBase: 5,
  });
  assert.equal(rows[0].speaker, "speaker_3");
  assert.equal(rows[0].speakerName, "Ana");
  assert.equal(rows[0].speakerNameFromUser, true);
  assert.equal(rows[1].speaker, "speaker_4");
  assert.equal(rows[1].speakerName, undefined);
  assert.deepEqual(newSpeakerIds, []);
});

test("a row the user assigned by hand passes its speaker to the new row it covers", () => {
  const oldRows = [
    {
      text: "a b c d e f g h",
      source: "mic",
      timestamp: at(0),
      endTimestamp: at(10),
      speaker: "speaker_0",
    },
    {
      text: "i j k",
      source: "mic",
      timestamp: at(10),
      endTimestamp: at(14),
      speaker: "speaker_2",
      speakerName: "Bo",
      speakerLocked: true,
      speakerLockSource: "user",
      speakerStatus: "locked",
    },
  ];
  const { rows } = buildRetranscribedTranscript({
    oldRows,
    takes: [
      take([
        { channel: "mic", cluster: "x", start: 0, end: 10, text: "A b c d e f g h." },
        // Diarization put this in the same voice; the user said it was Bo.
        { channel: "mic", cluster: "x", start: 10.5, end: 13.5, text: "I j k." },
      ]),
    ],
  });
  assert.equal(rows[0].speaker, "speaker_0");
  assert.equal(rows[1].speaker, "speaker_2");
  assert.equal(rows[1].speakerName, "Bo");
  assert.equal(rows[1].speakerLocked, true);
  assert.equal(rows[1].speakerLockSource, "user");
});

test("voices with no old rows get new ids past the base; one voice across two recordings keeps one", () => {
  const voiceA = [1, 0, 0];
  const voiceB = [0, 1, 0];
  const { rows, newSpeakerIds } = buildRetranscribedTranscript({
    oldRows: [],
    takes: [
      take([
        { channel: "mic", cluster: "t0:a", start: 0, end: 4, text: "first" },
        { channel: "mic", cluster: "t0:b", start: 5, end: 8, text: "second" },
      ]),
      {
        startedAtMs: at(600),
        durationMs: 30_000,
        turns: [{ channel: "mic", cluster: "t1:a", start: 0, end: 4, text: "third" }],
      },
    ],
    centroids: new Map([
      ["t0:a", voiceA],
      ["t0:b", voiceB],
      ["t1:a", [0.95, 0.05, 0]],
    ]),
    similarity: cosine,
    speakerIndexBase: 2,
  });
  assert.deepEqual(
    rows.map((row) => row.speaker),
    ["speaker_2", "speaker_3", "speaker_2"]
  );
  assert.deepEqual(newSpeakerIds, ["speaker_2", "speaker_3"]);
});

test("a new voice that matches one of the note's stored voices takes its id", () => {
  const { rows } = buildRetranscribedTranscript({
    oldRows: [],
    takes: [take([{ channel: "mic", cluster: "a", start: 0, end: 4, text: "hello" }])],
    centroids: new Map([["a", [0, 0, 1]]]),
    noteVoices: [{ speakerId: "speaker_7", voice: [0, 0.1, 1] }],
    similarity: cosine,
  });
  assert.equal(rows[0].speaker, "speaker_7");
});

test("on a call the microphone's main voice is the recorder, with no speaker id as live", () => {
  const { rows } = buildRetranscribedTranscript({
    oldRows: [],
    takes: [
      take(
        [
          { channel: "mic", cluster: "m1", start: 0, end: 10, text: "I talk the most here" },
          { channel: "system", cluster: "s1", start: 11, end: 14, text: "remote answer" },
          { channel: "mic", cluster: "m2", start: 15, end: 17, text: "someone next to me" },
        ],
        { isCall: true }
      ),
    ],
  });
  assert.deepEqual(
    rows.map((row) => [row.source, row.speaker]),
    [
      ["mic", undefined],
      ["system", "speaker_0"],
      ["mic", "speaker_1"],
    ]
  );
});

test("a side diarization could not split keeps the named speaker its live rows had", () => {
  const oldRows = [
    {
      text: "remote one two three",
      source: "system",
      timestamp: at(2),
      endTimestamp: at(6),
      speaker: "speaker_1",
      speakerName: "Dana",
    },
    { text: "mine", source: "mic", timestamp: at(7), endTimestamp: at(8), recorderName: "Jo" },
  ];
  const { rows } = buildRetranscribedTranscript({
    oldRows,
    takes: [
      take(
        [
          {
            channel: "system",
            cluster: "t:system:all",
            start: 2,
            end: 6,
            text: "Remote one two three.",
          },
          { channel: "mic", cluster: "t:mic:all", start: 7, end: 8, text: "Mine." },
        ],
        { isCall: true }
      ),
    ],
  });
  assert.equal(rows[0].speaker, "speaker_1");
  assert.equal(rows[0].speakerName, "Dana");
  assert.equal(rows[1].speaker, undefined);
  assert.equal(rows[1].recorderName, "Jo");
  assert.equal(rows[0].recorderName, "Jo");
});

test("a re-run that heard far less than the live transcript keeps the live rows", () => {
  const live = Array.from({ length: 6 }, (_, i) => ({
    text: "five words in this row",
    source: "mic",
    timestamp: at(i * 5),
    speaker: "speaker_0",
  }));
  const { rows, skippedTakes } = buildRetranscribedTranscript({
    oldRows: live,
    takes: [take([{ channel: "mic", cluster: "a", start: 0, end: 2, text: "only this" }])],
  });
  assert.deepEqual(rows, live);
  assert.equal(skippedTakes.length, 1);
  assert.equal(skippedTakes[0].liveWords, 30);
});

test("labels from diarization or a suggestion don't bind the re-run; the user's do", () => {
  const oldRows = [
    {
      text: "a b c d",
      source: "mic",
      timestamp: at(0),
      endTimestamp: at(4),
      speaker: "speaker_0",
      speakerLocked: true,
      speakerLockSource: "diarization",
    },
  ];
  const { rows } = buildRetranscribedTranscript({
    oldRows,
    takes: [take([{ channel: "mic", cluster: "x", start: 0, end: 4, text: "A b c d." }])],
  });
  assert.equal(rows[0].speaker, "speaker_0");
  assert.equal(rows[0].speakerLocked, undefined);
});

test("a turn is cut where a hand-assigned row starts and ends", () => {
  const oldRows = [
    {
      text: "x",
      source: "mic",
      timestamp: at(10),
      endTimestamp: at(12),
      speaker: "speaker_2",
      speakerLocked: true,
      speakerLockSource: "user",
    },
    {
      text: "y",
      source: "system",
      timestamp: at(3),
      endTimestamp: at(5),
      speaker: "speaker_3",
      speakerLocked: true,
      speakerLockSource: "user",
    },
  ];
  const pieces = splitTurnsAtLocks(
    [{ channel: "mic", cluster: "a", start: 4, end: 20 }],
    oldRows,
    T0
  );
  assert.deepEqual(
    pieces.map((p) => [p.start, p.end]),
    [
      [4, 10],
      [10, 12],
      [12, 20],
    ]
  );
});

test("mic turns that repeat what the system side said at the same time are dropped", () => {
  const turns = [
    { channel: "system", start: 0, end: 6, text: "we should ship the release on monday morning" },
    { channel: "mic", start: 0.1, end: 6, text: "we should ship the release on monday morning" },
    { channel: "mic", start: 7, end: 9, text: "sounds good to me" },
  ];
  assert.deepEqual(
    dropMicEchoTurns(turns).map((turn) => turn.text),
    ["we should ship the release on monday morning", "sounds good to me"]
  );
});

test("a file without a stored start is placed where its words line up with the live rows", () => {
  const oldRows = [
    {
      text: "the budget is about sixty percent",
      source: "mic",
      timestamp: at(12),
      endTimestamp: at(16),
    },
    { text: "we are halfway through", source: "mic", timestamp: at(17), endTimestamp: at(19) },
  ];
  const turns = [
    { channel: "mic", start: 10, end: 14, text: "The budget is about sixty percent." },
    { channel: "mic", start: 15, end: 17, text: "We are halfway through." },
  ];
  // The file really started 2 s after the time in its name.
  assert.equal(refineTakeStart(oldRows, turns, T0), T0 + 2000);
  assert.equal(refineTakeStart([], turns, T0), T0);
});

const { addToLiveBackup, restoreLiveRows } = require("../../src/helpers/meetingRetranscribeMerge");

test("restoring puts back the live rows of every re-run recording and keeps later ones", () => {
  const live = { text: "live words", source: "mic", timestamp: at(1) };
  const recordingA = take([]);
  const backup = addToLiveBackup(null, [recordingA], [live]);
  // A second re-run of the same recording keeps the original live rows.
  const again = addToLiveBackup(
    backup,
    [recordingA],
    [{ text: "first re-run", source: "mic", timestamp: at(1) }]
  );
  assert.deepEqual(again, backup);

  const later = { text: "recorded afterwards", source: "mic", timestamp: at(3600) };
  const current = [{ text: "re-run words", source: "mic", timestamp: at(1) }, later];
  assert.deepEqual(restoreLiveRows(current, again), [live, later]);
});

// After Stop the speaker pass saves a session's rows in seconds from its start.
const session = (startSeconds, seconds) => ({
  startedAtMs: at(startSeconds),
  durationMs: seconds * 1000,
});

test("rows saved in seconds are replaced, and the re-run is written in seconds too", () => {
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
  const result = buildRetranscribedTranscript({
    oldRows: live,
    sessions: [session(0, 60)],
    takes: [
      take([
        { channel: "mic", cluster: "a", start: 1, end: 3, text: "Hello, everyone." },
        { channel: "mic", cluster: "b", start: 6, end: 8, text: "Hi there." },
      ]),
    ],
  });
  assert.deepEqual(
    result.rows.map((row) => [
      row.text,
      row.timestamp,
      row.endTimestamp,
      row.speaker,
      row.speakerName,
    ]),
    [
      ["Hello, everyone.", 1, 3, "speaker_0", "Ana"],
      ["Hi there.", 6, 8, "speaker_1", undefined],
    ]
  );
  assert.equal(result.rows[0].recordingStartTimestamp, undefined);
  assert.deepEqual(result.replacedRows, live);
  assert.deepEqual(result.replacedTimes, [at(1), at(6)]);

  const backup = addToLiveBackup(null, [take([])], result.replacedRows, result.replacedTimes);
  assert.deepEqual(restoreLiveRows(result.rows, backup, [session(0, 60)]), live);
});

test("a re-run of the second session in seconds leaves the first session's rows as they were", () => {
  const first = [
    { text: "last week we said", source: "mic", timestamp: 2, speaker: "speaker_0" },
    { text: "and then", source: "mic", timestamp: 15, speaker: "speaker_0" },
  ];
  const second = [
    { text: "today then", source: "mic", timestamp: 1, speaker: "speaker_1" },
    { text: "more words", source: "mic", timestamp: 5, speaker: "speaker_1" },
  ];
  const sessions = [session(0, 20), session(3600, 10)];
  const { rows } = buildRetranscribedTranscript({
    oldRows: [...first, ...second],
    sessions,
    takes: [
      {
        startedAtMs: at(3600),
        durationMs: 10_000,
        turns: [
          { channel: "mic", cluster: "b", start: 1, end: 7, text: "Today then, more words." },
        ],
      },
    ],
  });
  assert.equal(rows.length, 3);
  assert.equal(rows[0], first[0]);
  assert.equal(rows[1], first[1]);
  assert.deepEqual(
    [rows[2].text, rows[2].timestamp, rows[2].speaker],
    ["Today then, more words.", 1, "speaker_1"]
  );
});

test("rows in seconds that no recording explains keep their place and are never replaced", () => {
  const orphan = {
    text: "audio already deleted",
    source: "mic",
    timestamp: 300,
    speaker: "speaker_0",
  };
  const live = { text: "hello there", source: "mic", timestamp: 1, speaker: "speaker_1" };
  // The orphan's run is longer than the only session's audio: an earlier session's.
  const { rows } = buildRetranscribedTranscript({
    oldRows: [orphan, live],
    sessions: [session(3600, 20)],
    takes: [
      {
        startedAtMs: at(3600),
        durationMs: 20_000,
        turns: [{ channel: "mic", cluster: "a", start: 1, end: 3, text: "Hello there." }],
      },
    ],
  });
  assert.deepEqual(
    rows.map((row) => [row.text, row.timestamp]),
    [
      ["audio already deleted", 300],
      ["Hello there.", 1],
    ]
  );
});

test("a hand-assigned row with no end of its own is cut at the next row, not by its word count", () => {
  const oldRows = [
    {
      text: "ja som dokončila návrh",
      source: "mic",
      timestamp: at(15),
      speaker: "speaker_2",
      speakerLocked: true,
      speakerLockSource: "user",
    },
    { text: "mám ešte otázky", source: "mic", timestamp: at(19.5), speaker: "speaker_2" },
  ];
  const pieces = splitTurnsAtLocks(
    [{ channel: "mic", cluster: "a", start: 15.2, end: 24 }],
    oldRows,
    T0
  );
  assert.deepEqual(
    pieces.map((p) => [p.start, p.end]),
    [
      [15.2, 19.5],
      [19.5, 24],
    ]
  );
});

test("a locked row survives a re-run that heard nothing there, or split it between two turns", () => {
  const T0 = 1_765_000_000_000;
  const sessions = [{ startedAtMs: T0, durationMs: 60_000 }];
  const live = () => [
    {
      id: "a",
      text: "good morning everyone today we start",
      source: "mic",
      timestamp: 0,
      endTimestamp: 6,
      speaker: "speaker_0",
      speakerName: "Zuzana",
      speakerNameFromUser: true,
    },
    {
      id: "b",
      text: "locked words here",
      source: "mic",
      timestamp: 10,
      endTimestamp: 12,
      speaker: "speaker_1",
      speakerName: "Laura",
      speakerNameFromUser: true,
      speakerLocked: true,
      speakerStatus: "locked",
      speakerLockSource: "user",
    },
    {
      id: "c",
      text: "and then we finish the meeting now ok",
      source: "mic",
      timestamp: 14,
      endTimestamp: 20,
      speaker: "speaker_0",
    },
  ];
  const take = (turns) => ({ startedAtMs: T0, durationMs: 60_000, turns });
  const around = [
    {
      channel: "mic",
      cluster: "x",
      start: 0,
      end: 6,
      text: "Good morning everyone today we start.",
    },
    {
      channel: "mic",
      cluster: "x",
      start: 14,
      end: 20,
      text: "And then we finish the meeting now ok.",
    },
  ];

  const silent = buildRetranscribedTranscript({ oldRows: live(), sessions, takes: [take(around)] });
  assert.deepEqual(
    silent.rows.map((row) => [row.text, row.speakerName ?? null, row.speakerLocked ?? false]),
    [
      ["Good morning everyone today we start.", "Zuzana", false],
      ["locked words here", "Laura", true],
      ["And then we finish the meeting now ok.", "Zuzana", false],
    ]
  );
  const backup = addToLiveBackup(null, [take(around)], silent.replacedRows, silent.replacedTimes);
  assert.deepEqual(
    restoreLiveRows(silent.rows, backup, sessions).map((row) => row.id),
    ["a", "b", "c"]
  );

  const split = buildRetranscribedTranscript({
    oldRows: live(),
    sessions,
    takes: [
      take([
        around[0],
        { channel: "mic", cluster: "y", start: 9, end: 10.9, text: "locked" },
        { channel: "mic", cluster: "y", start: 11.1, end: 13, text: "words here" },
        around[1],
      ]),
    ],
  });
  const locked = split.rows.filter((row) => row.speakerLocked);
  assert.equal(locked.length, 1);
  assert.equal(locked[0].speakerName, "Laura");
  assert.equal(split.rows.length, 4);
});
