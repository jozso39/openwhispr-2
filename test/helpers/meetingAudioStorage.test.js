// Meeting recordings kept beside their notes: the stereo timeline, the real
// FFmpeg encode, the note link in the file name, the retention sweep and the
// deletes that follow a note.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { createDb } = require("./harness/db.js");
const { setUserDataDir } = require("./harness/electronStub.js");
const AudioStorageManager = require("../../src/helpers/audioStorage.js");
const { noteIdFromMeetingFile } = AudioStorageManager;
const {
  MeetingAudioRecorder,
  MeetingAudioSession,
  MAX_EMPTY_TAKES_IN_A_ROW,
  createStereoTimeline,
} = require("../../src/helpers/meetingAudioRecorder.js");
const { getFFmpegPath } = require("../../src/helpers/ffmpegUtils.js");

const DAY_MS = 86400000;
const BYTES_PER_MS = 48; // 24 kHz mono s16le

function pcm(ms, value) {
  const samples = (ms * BYTES_PER_MS) / 2;
  const buffer = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) buffer.writeInt16LE(value, i * 2);
  return buffer;
}

// [left, right] of each stereo frame.
function frames(stereo) {
  const out = [];
  for (let i = 0; i < stereo.length; i += 4) {
    out.push([stereo.readInt16LE(i), stereo.readInt16LE(i + 2)]);
  }
  return out;
}

function storageIn(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-meeting-audio-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  setUserDataDir(dir);
  return new AudioStorageManager();
}

function backdate(filePath, ageMs) {
  const at = new Date(Date.now() - ageMs);
  fs.utimesSync(filePath, at, at);
}

function probeDurationSeconds(filePath) {
  const ffprobe = spawnSync(getFFmpegPath(), ["-hide_banner", "-i", filePath], {
    encoding: "utf8",
  });
  const match = /Duration: (\d+):(\d+):(\d+\.\d+)/.exec(ffprobe.stderr);
  assert.ok(match, `FFmpeg reads a duration from the file: ${ffprobe.stderr}`);
  const streams = /Audio: opus, 48000 Hz, stereo/.test(ffprobe.stderr);
  assert.ok(streams, `the file holds one stereo Opus stream: ${ffprobe.stderr}`);
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

test("the timeline puts the mic on the left and system audio on the right", () => {
  const timeline = createStereoTimeline();
  timeline.write("mic", pcm(100, 1000), 0);
  timeline.write("system", pcm(100, -2000), 0);
  const out = frames(timeline.flush());
  assert.equal(out.length, 2400);
  assert.deepEqual(out[0], [1000, -2000]);
  assert.deepEqual(out.at(-1), [1000, -2000]);
});

test("a pause in one channel is written as silence and keeps the other in place", () => {
  const timeline = createStereoTimeline();
  timeline.write("mic", pcm(100, 1000), 0);
  timeline.write("mic", pcm(100, 1000), 1100); // 1 s pause
  timeline.write("system", pcm(1200, 500), 0);
  const out = frames(timeline.flush());
  assert.equal(out.length, 1200 * 24);
  assert.deepEqual(out[50 * 24], [1000, 500]);
  assert.deepEqual(out[600 * 24], [0, 500], "the mic's pause is silence");
  assert.deepEqual(out[1150 * 24], [1000, 500], "the mic resumes where it was captured");
});

test("a backlog delivered faster than real time takes back the pause it seemed to be", () => {
  const timeline = createStereoTimeline();
  timeline.write("mic", pcm(100, 1000), 0);
  timeline.write("mic", pcm(100, 2000), 600); // looks like a 500 ms pause
  timeline.write("mic", pcm(100, 3000), 300); // ...but the backlog arrives
  const out = frames(timeline.flush());
  // The pause shrinks to what capture time still allows: 100 ms of mic, 100 ms
  // of silence, then the two chunks back to back.
  assert.equal(out.length, 400 * 24);
  assert.equal(out[150 * 24][0], 0);
  assert.equal(out[250 * 24][0], 2000);
  assert.equal(out[350 * 24][0], 3000);
});

test("a channel that never arrives does not hold the file back past the grace window", () => {
  const timeline = createStereoTimeline();
  timeline.write("mic", pcm(5000, 1000), 0);
  const drained = frames(timeline.drain(5000, 2000));
  assert.equal(drained.length, 3000 * 24);
  assert.deepEqual(drained[0], [1000, 0]);
  // Late system audio for the stretch already written goes after it.
  timeline.write("system", pcm(100, 700), 0);
  const rest = frames(timeline.flush());
  assert.deepEqual(rest[0], [1000, 700]);
});

test("records a meeting as a playable stereo Ogg Opus file whose length matches", async (t) => {
  const storage = storageIn(t);
  const filePath = storage.createMeetingAudioPath(42, "3f2a9c1e-session");
  let clock = 0;
  const recorder = new MeetingAudioRecorder(filePath, { now: () => clock });
  // 3 s of both channels in 100 ms chunks, the way capture delivers them.
  for (let at = 0; at < 3000; at += 100) {
    recorder.write("mic", pcm(100, 3000), at);
    recorder.write("system", pcm(100, -3000), at);
    clock = at + 100;
  }
  const result = await recorder.stop();
  assert.equal(result.success, true);
  assert.equal(result.durationMs, 3000);
  const seconds = probeDurationSeconds(filePath);
  assert.ok(Math.abs(seconds - 3) < 0.1, `duration ${seconds}s`);
});

test("a recording that never received a sample reports failure", async (t) => {
  const storage = storageIn(t);
  const recorder = new MeetingAudioRecorder(storage.createMeetingAudioPath(1, "empty"));
  const result = await recorder.stop();
  assert.equal(result.success, false);
});

test("a recording is linked to its note by name from its first sample", (t) => {
  const storage = storageIn(t);
  const filePath = storage.createMeetingAudioPath(42, "3f2a9c1e-session", new Date(2026, 11, 12));
  assert.equal(path.dirname(filePath), storage.meetingAudioDir);
  assert.match(
    path.basename(filePath),
    /^OpenWhisprPlus-Meeting-2026-12-12-00-00-00-n42-3f2a9c1e\.ogg$/
  );
  assert.equal(noteIdFromMeetingFile(path.basename(filePath)), 42);

  fs.writeFileSync(filePath, "ogg");
  fs.writeFileSync(storage.createMeetingAudioPath(7, "other"), "ogg");
  const listed = storage.listNoteAudio(42);
  assert.deepEqual(
    listed.map((recording) => recording.fileName),
    [path.basename(filePath)]
  );
  assert.equal(storage.getNoteAudioPath(42, path.basename(filePath)), filePath);
  assert.equal(storage.getNoteAudioPath(7, path.basename(filePath)), null, "not another note's");
  assert.equal(storage.getNoteAudioPath(42, "../escape-n42-a.ogg"), null);
});

test("a meeting file never reads as a dictation's recording", (t) => {
  const storage = storageIn(t);
  fs.writeFileSync(storage.createMeetingAudioPath(5, "abc"), "ogg");
  // Dictation 5's recording is not the meeting recording of note 5.
  assert.equal(storage.getAudioPath(5), null);
});

test("the retention sweep deletes expired dictation and meeting audio and keeps the rest", (t) => {
  const storage = storageIn(t);
  const oldMeeting = storage.createMeetingAudioPath(1, "old");
  const newMeeting = storage.createMeetingAudioPath(2, "new");
  const oldDictation = path.join(storage.audioDir, "OpenWhisprPlus-11.webm");
  const newDictation = path.join(storage.audioDir, "OpenWhisprPlus-12.webm");
  for (const file of [oldMeeting, newMeeting, oldDictation, newDictation]) {
    fs.writeFileSync(file, "audio");
  }
  backdate(oldMeeting, 8 * DAY_MS);
  backdate(oldDictation, 8 * DAY_MS);
  backdate(newMeeting, 6 * DAY_MS);

  const cleared = [];
  const result = storage.cleanupExpiredAudio(7, { clearAudioFlags: (ids) => cleared.push(...ids) });

  assert.equal(result.deleted, 2);
  assert.equal(fs.existsSync(oldMeeting), false);
  assert.equal(fs.existsSync(oldDictation), false);
  assert.equal(fs.existsSync(newMeeting), true);
  assert.equal(fs.existsSync(newDictation), true);
  assert.deepEqual(cleared, ["11"], "only the dictation's flag is cleared");
  assert.equal(storage.getStorageUsage().fileCount, 2, "usage counts both kinds");
});

test("keep forever is a retention no recording outlives", async (t) => {
  const { KEEP_AUDIO_FOREVER_DAYS, audioNeverExpires } =
    await import("../../src/utils/audioRetention.js");
  assert.equal(audioNeverExpires(KEEP_AUDIO_FOREVER_DAYS), true);
  assert.equal(audioNeverExpires(90), false);
  assert.ok(KEEP_AUDIO_FOREVER_DAYS > 0, "zero still means no audio is stored");

  const {
    applyRetentionSettings,
    DEFAULT_RETENTION_SETTINGS,
  } = require("../../src/helpers/retentionSettings.js");
  const { settings } = applyRetentionSettings(DEFAULT_RETENTION_SETTINGS, {
    audioRetentionDays: KEEP_AUDIO_FOREVER_DAYS,
  });
  assert.equal(settings.audioRetentionDays, KEEP_AUDIO_FOREVER_DAYS, "main accepts the value");

  const storage = storageIn(t);
  const meeting = storage.createMeetingAudioPath(3, "kept");
  fs.writeFileSync(meeting, "ogg");
  backdate(meeting, 5 * 365 * DAY_MS);
  storage.cleanupExpiredAudio(KEEP_AUDIO_FOREVER_DAYS, null);
  assert.equal(fs.existsSync(meeting), true);
});

test("deleting a note deletes its recordings and no other note's", (t) => {
  const storage = storageIn(t);
  const first = storage.createMeetingAudioPath(9, "one");
  const second = storage.createMeetingAudioPath(9, "two");
  const other = storage.createMeetingAudioPath(90, "keep");
  for (const file of [first, second, other]) fs.writeFileSync(file, "ogg");

  assert.equal(storage.deleteNoteAudio(9).deleted, 2);
  assert.equal(fs.existsSync(first), false);
  assert.equal(fs.existsSync(second), false);
  assert.equal(fs.existsSync(other), true);
});

test("the sweep removes recordings whose note is gone, except the one being written", (t) => {
  const db = createDb(t);
  if (!db) return;
  const kept = db.saveNote("Kept", "content").note;
  const deleted = db.saveNote("Deleted", "content").note;
  const storage = new AudioStorageManager();

  const keptFile = storage.createMeetingAudioPath(kept.id, "a");
  const orphan = storage.createMeetingAudioPath(deleted.id, "b");
  const recording = storage.createMeetingAudioPath(deleted.id + 100, "live");
  for (const file of [keptFile, orphan, recording]) fs.writeFileSync(file, "ogg");
  db.deleteNote(deleted.id);

  const live = db.getLiveNoteIds();
  assert.equal(live.has(kept.id), true);
  assert.equal(live.has(deleted.id), false, "a tombstoned note is gone");
  storage.deleteOrphanedMeetingAudio((noteId) => live.has(noteId), { exceptPaths: [recording] });

  assert.equal(fs.existsSync(keptFile), true);
  assert.equal(fs.existsSync(orphan), false);
  assert.equal(fs.existsSync(recording), true);
});

test("a recording moved to its note's copy mid-meeting keeps every sample and the sweep keeps it", async (t) => {
  const storage = storageIn(t);
  const lostNote = 11;
  const copyNote = 500;
  const filePath = storage.createMeetingAudioPath(lostNote, "copy-session");
  let clock = 0;
  const recorder = new MeetingAudioRecorder(filePath, { now: () => clock });
  t.after(() => recorder.stop());
  // 100 ms of both channels every 100 ms, as capture delivers them.
  const record = async (chunks) => {
    for (let i = 0; i < chunks; i++) {
      recorder.write("mic", pcm(100, 3000), clock);
      recorder.write("system", pcm(100, -3000), clock);
      clock += 100;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  let chunks = 0;
  while (!fs.existsSync(filePath) && chunks < 100) {
    await record(1);
    chunks++;
  }
  assert.equal(fs.existsSync(filePath), true, "FFmpeg created the file while recording");

  recorder.filePath = storage.moveMeetingAudioToNote(recorder.filePath, copyNote);
  assert.equal(noteIdFromMeetingFile(path.basename(recorder.filePath)), copyNote);
  assert.equal(fs.existsSync(filePath), false, "renamed, not copied");
  await record(15);
  chunks += 15;
  const result = await recorder.stop();

  assert.equal(result.success, true);
  assert.equal(result.path, recorder.filePath);
  const seconds = probeDurationSeconds(recorder.filePath);
  const expected = chunks / 10;
  assert.ok(
    Math.abs(seconds - expected) < 0.1,
    `duration ${seconds}s of ${expected}s, written on through the rename`
  );
  assert.deepEqual(storage.listNoteAudio(lostNote), []);
  assert.equal(storage.listNoteAudio(copyNote).length, 1);
  storage.deleteOrphanedMeetingAudio((noteId) => noteId === copyNote);
  assert.equal(fs.existsSync(recorder.filePath), true, "the copy is live, so its file stays");
});

test("only a meeting file in the recordings folder is moved", (t) => {
  const storage = storageIn(t);
  const outside = path.join(
    path.dirname(storage.meetingAudioDir),
    "OpenWhisprPlus-Meeting-x-n3-ab.ogg"
  );
  assert.equal(storage.moveMeetingAudioToNote(outside, 4), null);
  const dictation = path.join(storage.meetingAudioDir, "OpenWhisprPlus-2026-12-12-00-00-00-7.webm");
  assert.equal(storage.moveMeetingAudioToNote(dictation, 4), null);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

// 100 ms of both channels, stamped now, the way capture delivers them.
function feedNow(target) {
  const at = Date.now() - 100;
  target.write("mic", pcm(100, 3000), at);
  target.write("system", pcm(100, -3000), at);
}

async function feedUntil(target, done, maxChunks = 150) {
  for (let i = 0; i < maxChunks && !done(); i++) {
    feedNow(target);
    await tick();
  }
  assert.equal(done(), true, "waited too long for FFmpeg");
}

test("an encoder killed mid-meeting keeps its file, and the rest goes to a second take", async (t) => {
  const storage = storageIn(t);
  const changed = [];
  const restarted = [];
  const session = new MeetingAudioSession({
    storage,
    noteId: 7,
    sessionId: "kill-session",
    onChanged: (noteId) => changed.push(noteId),
    onRestarted: (noteId) => restarted.push(noteId),
  });
  t.after(() => session.finish());
  const [first] = session.protectedPaths;
  await feedUntil(session, () => fs.existsSync(first));
  await feedUntil(session, () => fs.statSync(first).size > 4000);

  session._current.recorder._process.kill("SIGKILL");
  await feedUntil(session, () => session.protectedPaths.length === 2);
  const second = session.protectedPaths[1];
  assert.notEqual(second, first, "a take of its own");
  await feedUntil(session, () => fs.existsSync(second));
  for (let i = 0; i < 10; i++) {
    feedNow(session);
    await tick();
  }
  await session.finish();

  assert.deepEqual(restarted, [7], "the user hears of it once");
  assert.equal(fs.existsSync(first), true, "the killed take is kept");
  const takes = storage.listNoteAudio(7);
  assert.equal(takes.length, 2);
  for (const take of takes) {
    const seconds = probeDurationSeconds(path.join(storage.meetingAudioDir, take.fileName));
    assert.ok(seconds > 0.5, `take ${JSON.stringify(take)} plays for ${seconds}s`);
  }
  assert.ok(changed.includes(7));
  assert.deepEqual(session.protectedPaths, [], "nothing held once settled");
});

test("an encoder killed before it wrote audio leaves no file, and a second take records the rest", async (t) => {
  const storage = storageIn(t);
  const restarted = [];
  const stopped = [];
  const session = new MeetingAudioSession({
    storage,
    noteId: 8,
    sessionId: "early",
    onRestarted: (noteId) => restarted.push(noteId),
    onStopped: (noteId) => stopped.push(noteId),
  });
  t.after(() => session.finish());
  const [first] = session.protectedPaths;
  session._current.recorder._process.kill("SIGKILL");
  await feedUntil(session, () => session.protectedPaths.length === 2);
  const second = session.protectedPaths[1];
  await feedUntil(session, () => fs.existsSync(second));
  await session.finish();
  assert.deepEqual(restarted, [8]);
  assert.deepEqual(stopped, []);
  assert.equal(fs.existsSync(first), false, "nothing to keep from the first");
  assert.equal(storage.listNoteAudio(8).length, 1);
});

// Takes without FFmpeg: each reports audio, and ends when the test says so.
function fakeRecorders({ keeps = () => true } = {}) {
  const made = [];
  const createRecorder = (filePath, { onUnexpectedEnd }) => {
    const recorder = {
      filePath,
      receivedAudio: true,
      writes: 0,
      write() {
        this.writes++;
      },
      end: () => onUnexpectedEnd(new Error("killed")),
      stop: async () => {
        const success = keeps(made.indexOf(recorder));
        if (success) fs.writeFileSync(recorder.filePath, "ogg");
        return { success, path: recorder.filePath };
      },
    };
    made.push(recorder);
    return recorder;
  };
  return { made, createRecorder };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a long meeting restarts as often as its takes keep audio, and every take moves to the copy", async (t) => {
  const storage = storageIn(t);
  const { made, createRecorder } = fakeRecorders();
  const restarted = [];
  const session = new MeetingAudioSession({
    storage,
    noteId: 3,
    sessionId: "s",
    createRecorder,
    onRestarted: (noteId) => restarted.push(noteId),
  });
  for (let i = 0; i < 9; i++) {
    made.at(-1).end();
    await settle();
  }
  assert.equal(made.length, 10, "no cap while takes keep audio");
  assert.deepEqual(restarted, [3], "said once");

  session.moveToNote(30);
  await session.finish();
  assert.equal(storage.listNoteAudio(3).length, 0);
  assert.equal(storage.listNoteAudio(30).length, 10);
});

test("takes in a row that keep nothing stop the saving, and the user hears so once", async (t) => {
  const storage = storageIn(t);
  // The first take keeps audio; every later one ends before writing any.
  const { made, createRecorder } = fakeRecorders({ keeps: (index) => index === 0 });
  const restarted = [];
  const stopped = [];
  const session = new MeetingAudioSession({
    storage,
    noteId: 6,
    sessionId: "s",
    createRecorder,
    onRestarted: (noteId) => restarted.push(noteId),
    onStopped: (noteId) => stopped.push(noteId),
  });
  for (let i = 0; i < 6; i++) {
    made.at(-1).end();
    await settle();
  }
  assert.equal(made.length, 1 + MAX_EMPTY_TAKES_IN_A_ROW, "a kept take, then the empty ones");
  assert.deepEqual(restarted, [6]);
  assert.deepEqual(stopped, [6], "said once, in words that are true");
  session.write("mic", pcm(100, 1), Date.now());
  assert.equal(made.at(-1).writes, 0, "nothing is written once saving stopped");
  await session.finish();
  assert.equal(storage.listNoteAudio(6).length, 1, "the audio saved before is kept");
});

test("a failed start deletes every take", async (t) => {
  const storage = storageIn(t);
  const { made, createRecorder } = fakeRecorders();
  const session = new MeetingAudioSession({ storage, noteId: 4, sessionId: "s", createRecorder });
  made[0].end();
  await session.finish({ keep: false });
  assert.deepEqual(storage.listNoteAudio(4), []);
});

test("a note deleted mid-meeting keeps the meeting's takes for its copy", async (t) => {
  const storage = storageIn(t);
  const { made, createRecorder } = fakeRecorders();
  const session = new MeetingAudioSession({ storage, noteId: 5, sessionId: "s", createRecorder });
  made[0].end();
  await settle();
  fs.writeFileSync(made[1].filePath, "ogg");
  storage.deleteNoteAudio(5, { exceptPaths: session.protectedPaths });
  assert.equal(fs.existsSync(made[0].filePath), true);
  assert.equal(fs.existsSync(made[1].filePath), true);
});

test("every folder, space and account delete sweeps the recordings it orphaned", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");
  const sites = [
    /this\.databaseManager\.deleteFolder\(id\);\s*if \(result\?\.success\) \{\s*this\._sweepOrphanedMeetingAudio\(\);/,
    /this\.databaseManager\.hardDeleteFolder\(id, options\);\s*if \(result\?\.success\) \{\s*this\._sweepOrphanedMeetingAudio\(\);/,
    /this\.databaseManager\.purgeSpace\(id, options\);\s*if \(result\?\.success\) \{\s*this\._sweepOrphanedMeetingAudio\(\);/,
    /deleteAudioForTranscriptions\(result\.deletedTranscriptionIds\);\s*this\._sweepOrphanedMeetingAudio\(\);/,
  ];
  for (const site of sites) assert.match(source, site);
});

test("every path that deletes a note by id deletes its recordings", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../src/helpers/ipcHandlers.js"), "utf8");
  const sites = [
    /hardDeleteNote\(id, \{ expected \}\);\s*if \(result\?\.success\) \{\s*this\._deleteNoteAudio\(id\);/,
    /for \(const noteId of result\.deletedNoteIds \?\? \[\]\) \{\s*this\._deleteNoteAudio\(noteId\);/,
    /deleteNoteInternal\(id\) \{[\s\S]{0,300}this\._deleteNoteAudio\(id\);/,
  ];
  for (const site of sites) assert.match(source, site);
});

test("a kept take reports its file and first sample's time; a queued re-run's file outlives retention", async (t) => {
  const storage = storageIn(t);
  const made = [];
  const saved = [];
  const session = new MeetingAudioSession({
    storage,
    noteId: 5,
    sessionId: "take-start",
    createRecorder: (filePath) => {
      const recorder = {
        filePath,
        receivedAudio: true,
        write() {},
        stop: async () => {
          fs.writeFileSync(recorder.filePath, "ogg");
          return { success: true, path: recorder.filePath, startedAt: 1234 };
        },
      };
      made.push(recorder);
      return recorder;
    },
    onTakeSaved: (filePath, startedAt) => saved.push([filePath, startedAt]),
  });
  await session.finish();
  const [file] = storage.listNoteAudio(5);
  assert.deepEqual(saved, [[path.join(storage.meetingAudioDir, file.fileName), 1234]]);

  backdate(saved[0][0], 30 * DAY_MS);
  storage.cleanupExpiredAudio(7, null, { exceptPaths: [saved[0][0]] });
  assert.equal(fs.existsSync(saved[0][0]), true);
  storage.cleanupExpiredAudio(7, null);
  assert.equal(fs.existsSync(saved[0][0]), false);
});
