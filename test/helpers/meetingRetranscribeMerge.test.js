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
  const earlier = { text: "from last week", source: "mic", timestamp: at(-3600), speaker: "speaker_0" };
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
    { text: "one two three four five", source: "mic", timestamp: at(0), endTimestamp: at(5), speaker: "speaker_3", speakerName: "Ana", speakerNameFromUser: true },
    { text: "six seven eight", source: "mic", timestamp: at(6), endTimestamp: at(9), speaker: "speaker_4" },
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
    { text: "a b c d e f g h", source: "mic", timestamp: at(0), endTimestamp: at(10), speaker: "speaker_0" },
    { text: "i j k", source: "mic", timestamp: at(10), endTimestamp: at(14), speaker: "speaker_2", speakerName: "Bo", speakerLocked: true, speakerLockSource: "user", speakerStatus: "locked" },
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
      { startedAtMs: at(600), durationMs: 30_000, turns: [{ channel: "mic", cluster: "t1:a", start: 0, end: 4, text: "third" }] },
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
    { text: "remote one two three", source: "system", timestamp: at(2), endTimestamp: at(6), speaker: "speaker_1", speakerName: "Dana" },
    { text: "mine", source: "mic", timestamp: at(7), endTimestamp: at(8), recorderName: "Jo" },
  ];
  const { rows } = buildRetranscribedTranscript({
    oldRows,
    takes: [
      take(
        [
          { channel: "system", cluster: "t:system:all", start: 2, end: 6, text: "Remote one two three." },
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
    { text: "a b c d", source: "mic", timestamp: at(0), endTimestamp: at(4), speaker: "speaker_0", speakerLocked: true, speakerLockSource: "diarization" },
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
    { text: "x", source: "mic", timestamp: at(10), endTimestamp: at(12), speaker: "speaker_2", speakerLocked: true, speakerLockSource: "user" },
    { text: "y", source: "system", timestamp: at(3), endTimestamp: at(5), speaker: "speaker_3", speakerLocked: true, speakerLockSource: "user" },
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
    { text: "the budget is about sixty percent", source: "mic", timestamp: at(12), endTimestamp: at(16) },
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
  const again = addToLiveBackup(backup, [recordingA], [{ text: "first re-run", source: "mic", timestamp: at(1) }]);
  assert.deepEqual(again, backup);

  const later = { text: "recorded afterwards", source: "mic", timestamp: at(3600) };
  const current = [{ text: "re-run words", source: "mic", timestamp: at(1) }, later];
  assert.deepEqual(restoreLiveRows(current, again), [live, later]);
});
