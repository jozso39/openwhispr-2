// Re-transcribes a meeting from its saved audio after the call: each side of
// every recording is diarized on its own, each speaker turn is transcribed in
// one piece, and the result replaces that recording's live rows while keeping
// the names and hand-assigned speakers the user gave (meetingRetranscribeMerge).
const fs = require("fs");
const path = require("path");
const debugLogger = require("./debugLogger");
const {
  buildRetranscribedTranscript,
  dropMicEchoTurns,
  refineTakeStart,
  splitTurnsAtLocks,
  addToLiveBackup,
  restoreLiveRows,
  placeOnTimeline,
} = require("./meetingRetranscribeMerge");
const { createSustainedSystemAudioDetector } = require("./meetingDiarizationInput");
const {
  pcm16ToWav,
  MEETING_MIC_ACTIVITY_RMS,
  MEETING_SYSTEM_ACTIVITY_RMS,
} = require("../utils/audioUtils");

const SAMPLE_RATE = 16000;
const BYTES_PER_SECOND = SAMPLE_RATE * 2;
const FRAME_SECONDS = 0.1;
// On speakers the microphone also hears the remote side; a microphone voice
// this close to a voice of the system side is that echo.
const ECHO_VOICE_SIMILARITY = 0.6;
// Same-speaker segments closer than this become one turn, up to MAX_TURN_SECONDS.
const TURN_JOIN_GAP_SECONDS = 1;
const MAX_TURN_SECONDS = 30;
const TURN_PAD_SECONDS = 0.15;
// Without diarization: speech regions from energy alone.
const REGION_JOIN_GAP_SECONDS = 0.6;
const MIN_REGION_SECONDS = 0.3;
const WAIT_POLL_MS = 2000;
// Progress within a take: decoding takes the first tenth; of each side's
// share, diarization takes this part and transcribing its turns the rest.
const DECODE_SHARE = 0.1;
const DIARIZE_SHARE = 0.45;
const CHANNELS = [
  { channel: "mic", index: 0 },
  { channel: "system", index: 1 },
];

// "OpenWhisprPlus-Meeting-2026-12-14-09-30-05-n12-ab12cd34.ogg" → its time and session,
// which survive a rename to another note.
const FILE_NAME_RE =
  /-Meeting-(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-n\d+-([A-Za-z0-9]+)\.ogg$/;

function sessionOf(filePath) {
  return FILE_NAME_RE.exec(path.basename(filePath))?.[7] ?? path.basename(filePath);
}

function takeKey(filePath) {
  const match = FILE_NAME_RE.exec(path.basename(filePath));
  return match ? `${match.slice(1, 7).join("")}-${match[7]}` : path.basename(filePath);
}

function startFromFileName(filePath) {
  const match = FILE_NAME_RE.exec(path.basename(filePath));
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  return new Date(year, month - 1, day, hour, minute, second).getTime();
}

// An Ogg Opus file's length from its last page's granule position, which
// counts 48 kHz samples whatever the input rate, less the header's pre-skip.
// Null when the file can't be read that way.
function oggOpusDurationSeconds(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(Math.min(size, 512));
    fs.readSync(fd, head, 0, head.length, 0);
    const opusHead = head.indexOf("OpusHead");
    if (head.indexOf("OggS") !== 0 || opusHead < 0) return null;
    const preSkip = head.readUInt16LE(opusHead + 10);
    const tail = Buffer.alloc(Math.min(size, 65536));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    const last = tail.lastIndexOf("OggS");
    if (last < 0 || last + 14 > tail.length) return null;
    const granule = Number(tail.readBigInt64LE(last + 6));
    return granule > preSkip ? (granule - preSkip) / 48000 : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function frameRms(buffer) {
  let sum = 0;
  const count = Math.floor(buffer.length / 2);
  for (let i = 0; i < count; i += 1) {
    const sample = buffer.readInt16LE(i * 2) / 32768;
    sum += sample * sample;
  }
  return count > 0 ? Math.sqrt(sum / count) : 0;
}

// 100 ms frames of a 16 kHz mono WAV: true where someone is audible.
function audibleFrames(wavPath, threshold) {
  const frameBytes = Math.round(FRAME_SECONDS * BYTES_PER_SECOND);
  const frames = [];
  const fd = fs.openSync(wavPath, "r");
  try {
    const { dataOffset, dataBytes } = wavData(fd);
    const chunk = Buffer.alloc(frameBytes * 100);
    for (let offset = 0; offset < dataBytes; offset += chunk.length) {
      const read = fs.readSync(
        fd,
        chunk,
        0,
        Math.min(chunk.length, dataBytes - offset),
        dataOffset + offset
      );
      for (let at = 0; at + frameBytes <= read; at += frameBytes) {
        frames.push(frameRms(chunk.subarray(at, at + frameBytes)) >= threshold);
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return frames;
}

function wavData(fd) {
  const head = Buffer.alloc(4096);
  const read = fs.readSync(fd, head, 0, head.length, 0);
  const at = head.subarray(0, read).indexOf("data");
  if (at < 0) throw new Error("Not a WAV file");
  return { dataOffset: at + 8, dataBytes: head.readUInt32LE(at + 4) };
}

function readPcm(wavPath, startSeconds, endSeconds) {
  const fd = fs.openSync(wavPath, "r");
  try {
    const { dataOffset, dataBytes } = wavData(fd);
    const from = Math.max(0, Math.floor(startSeconds * SAMPLE_RATE) * 2);
    const to = Math.min(dataBytes, Math.ceil(endSeconds * SAMPLE_RATE) * 2);
    if (to <= from) return Buffer.alloc(0);
    const buffer = Buffer.alloc(to - from);
    fs.readSync(fd, buffer, 0, buffer.length, dataOffset + from);
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

function speechRegions(frames) {
  const regions = [];
  let current = null;
  frames.forEach((audible, index) => {
    const t = index * FRAME_SECONDS;
    if (!audible) return;
    if (current && t - current.end <= REGION_JOIN_GAP_SECONDS) current.end = t + FRAME_SECONDS;
    else {
      if (current) regions.push(current);
      current = { start: t, end: t + FRAME_SECONDS };
    }
  });
  if (current) regions.push(current);
  return regions.filter((region) => region.end - region.start >= MIN_REGION_SECONDS);
}

// Where a note's live transcript is kept while a re-run replaces it.
const liveBackupFile = (backupDir, noteId) => path.join(backupDir, `${noteId}.json`);

// Diarization may give two speakers on one side at once (crosstalk). Each
// moment goes to the speaker whose segment began last, so no stretch of audio
// is transcribed into two turns.
function withoutOverlaps(segments) {
  const points = [...new Set(segments.flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b);
  const pieces = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [from, to] = [points[i], points[i + 1]];
    const owner = segments
      .filter((s) => s.start <= from && s.end >= to)
      .reduce((best, s) => (!best || s.start > best.start ? s : best), null);
    if (!owner) continue;
    const last = pieces.at(-1);
    if (last && last.end === from && last.speaker === (owner.speaker ?? null)) last.end = to;
    else pieces.push({ start: from, end: to, speaker: owner.speaker ?? null });
  }
  return pieces;
}

// Diarized segments of one side → turns: one speaker's consecutive speech up to
// MAX_TURN_SECONDS. Exported for its tests.
function segmentsToTurns(segments) {
  const sorted = withoutOverlaps(segments);
  const turns = [];
  for (const segment of sorted) {
    const last = turns.at(-1);
    if (
      last &&
      last.speaker === segment.speaker &&
      segment.start - last.end <= TURN_JOIN_GAP_SECONDS &&
      segment.end - last.start <= MAX_TURN_SECONDS
    ) {
      last.end = Math.max(last.end, segment.end);
    } else {
      turns.push({ start: segment.start, end: segment.end, speaker: segment.speaker ?? null });
    }
  }
  return turns;
}

// The detector may answer a group it can't split (Czech or Slovak) or
// "unknown"; only a plain language code picks the language.
const isLanguageCode = (value) =>
  typeof value === "string" && value !== "unknown" && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(value);

function majority(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

// A call is system audio heard for 2 s with no 3 s gap, as the live meeting
// decides it; a few notification sounds don't make one.
function isCallAudio(systemFrames) {
  const detector = createSustainedSystemAudioDetector();
  return systemFrames.some((audible, index) =>
    detector.recordChunk({
      audible,
      durationMs: FRAME_SECONDS * 1000,
      timestampMs: index * FRAME_SECONDS * 1000,
    })
  );
}

const errorCode = (error) => error?.retranscribeCode ?? "FAILED";
const failure = (code, message) => Object.assign(new Error(message), { retranscribeCode: code });

class MeetingRetranscriber {
  constructor({
    stateFile,
    backupDir,
    tempDir,
    listNoteAudio,
    isFileBusy = () => false,
    isMeetingRecording = () => false,
    isNoteRecording = () => false,
    decodeChannel,
    diarize = null,
    extractCentroids = null,
    transcribe,
    detectLanguage = null,
    readNote,
    writeTranscript,
    getNoteVoices = () => [],
    saveNoteVoices = () => {},
    speakerIndexBase = () => 0,
    applyProfiles = () => {},
    similarity = null,
    onStatus = () => {},
    waitMs = WAIT_POLL_MS,
  }) {
    Object.assign(this, {
      stateFile,
      backupDir,
      tempDir,
      listNoteAudio,
      isFileBusy,
      isMeetingRecording,
      isNoteRecording,
      decodeChannel,
      diarize,
      extractCentroids,
      transcribe,
      detectLanguage,
      readNote,
      writeTranscript,
      getNoteVoices,
      saveNoteVoices,
      speakerIndexBase,
      applyProfiles,
      similarity,
      onStatus,
      waitMs,
    });
    this._state = this._load();
    this._current = null;
    this._running = null;
    this._statuses = new Map();
    // A job the app quit in the middle of starts again from the beginning.
    if (this._state.jobs.length > 0) this._pump();
  }

  _load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, "utf8"));
      return {
        jobs: Array.isArray(parsed.jobs)
          ? parsed.jobs.filter((job) => Number.isInteger(job?.noteId))
          : [],
        starts: parsed.starts && typeof parsed.starts === "object" ? parsed.starts : {},
      };
    } catch {
      return { jobs: [], starts: {} };
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const temp = `${this.stateFile}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(this._state));
      fs.renameSync(temp, this.stateFile);
    } catch (error) {
      debugLogger.warn("Could not save re-transcription jobs", { error: error.message }, "meeting");
    }
  }

  // The exact start of a recording, known when its take is saved.
  recordTakeStart(filePath, startedAtMs) {
    if (!Number.isFinite(startedAtMs)) return;
    this._state.starts[takeKey(filePath)] = startedAtMs;
    this._save();
  }

  // Files a queued or running job will read: retention keeps them until it ends.
  get protectedPaths() {
    const paths = [];
    for (const job of this._state.jobs) {
      for (const recording of this._recordingsOf(job)) paths.push(recording.filePath);
    }
    return paths;
  }

  _safeList(noteId) {
    try {
      return this.listNoteAudio(noteId) ?? [];
    } catch {
      return [];
    }
  }

  // The note's recordings with their exact length when the file gives it.
  _listRecordings(noteId) {
    return this._safeList(noteId).map((recording) => ({
      ...recording,
      durationSeconds: oggOpusDurationSeconds(recording.filePath) ?? recording.durationSeconds ?? 0,
    }));
  }

  // When a recording started: kept when it was saved, else from its file name.
  _takeStart(recording) {
    const known = this._state.starts[takeKey(recording.filePath)];
    if (Number.isFinite(known)) return known;
    return (
      startFromFileName(recording.filePath) ??
      recording.recordedAt - (recording.durationSeconds ?? 0) * 1000
    );
  }

  // Every recording session of the note ("record more" adds one; an encoder
  // restart adds a file to the same one), which its stored rows count from.
  _sessions(noteId) {
    const bySession = new Map();
    for (const recording of this._listRecordings(noteId)) {
      const start = this._takeStart(recording);
      const end = start + recording.durationSeconds * 1000;
      const id = sessionOf(recording.filePath);
      const seen = bySession.get(id);
      bySession.set(
        id,
        seen ? { start: Math.min(seen.start, start), end: Math.max(seen.end, end) } : { start, end }
      );
    }
    return [...bySession.values()].map(({ start, end }) => ({
      startedAtMs: start,
      durationMs: end - start,
    }));
  }

  // A job started after "record more" covers that session only. Files are named
  // by their take key, which a move to another note doesn't change.
  _recordingsOf(job) {
    const all = this._listRecordings(job.noteId);
    const files = job.options?.files;
    return Array.isArray(files) && files.length > 0
      ? all.filter((recording) => files.includes(takeKey(recording.filePath)))
      : all;
  }

  _backupPath(noteId) {
    return liveBackupFile(this.backupDir, noteId);
  }

  _readBackup(noteId) {
    try {
      return JSON.parse(fs.readFileSync(this._backupPath(noteId), "utf8"));
    } catch {
      return null;
    }
  }

  getStatus(noteId) {
    const status = this._statuses.get(noteId);
    const queued = this._state.jobs.some((job) => job.noteId === noteId);
    return {
      noteId,
      state: this._current?.noteId === noteId ? "running" : queued ? "queued" : "idle",
      progress: status?.progress ?? 0,
      error: status?.error ?? null,
      canRestore: fs.existsSync(this._backupPath(noteId)),
      hasAudio: this._safeList(noteId).length > 0,
    };
  }

  _emit(noteId, patch = {}) {
    const previous = this._statuses.get(noteId) ?? {};
    this._statuses.set(noteId, { ...previous, ...patch });
    this.onStatus(this.getStatus(noteId));
  }

  queue(noteId, options = {}) {
    if (!Number.isInteger(noteId)) return { success: false, error: "INVALID_NOTE" };
    if (this._safeList(noteId).length === 0) return { success: false, error: "NO_AUDIO" };
    const job = {
      noteId,
      options: {
        provider: typeof options.provider === "string" ? options.provider : null,
        model: typeof options.model === "string" ? options.model : null,
        language: typeof options.language === "string" ? options.language : null,
        files: Array.isArray(options.files)
          ? options.files.filter((file) => typeof file === "string")
          : null,
      },
    };
    if (this._recordingsOf(job).length === 0) return { success: false, error: "NO_AUDIO" };
    const index = this._state.jobs.findIndex((existing) => existing.noteId === noteId);
    // A queued job for the note widens to every file either asked for.
    if (index >= 0 && this._current?.noteId !== noteId) {
      const previous = this._state.jobs[index].options.files;
      if (!previous || !job.options.files) job.options.files = null;
      else job.options.files = [...new Set([...previous, ...job.options.files])];
      this._state.jobs[index] = job;
    } else if (index < 0) this._state.jobs.push(job);
    this._save();
    this._emit(noteId, { progress: 0, error: null });
    this._pump();
    return { success: true };
  }

  cancel(noteId) {
    const before = this._state.jobs.length;
    this._state.jobs = this._state.jobs.filter((job) => job.noteId !== noteId);
    if (this._current?.noteId === noteId) this._current.abort.abort();
    if (this._state.jobs.length !== before) this._save();
    this._emit(noteId, { progress: 0, error: null });
    return { success: true };
  }

  async restore(noteId) {
    const backup = this._readBackup(noteId);
    if (!backup) return { success: false, error: "NOTHING_TO_RESTORE" };
    if (this.isNoteRecording(noteId)) return { success: false, error: "NOTE_RECORDING" };
    const note = this.readNote(noteId);
    if (!note || note.deleted_at) return { success: false, error: "NOTE_GONE" };
    const rows = restoreLiveRows(parseRows(note.transcript), backup, this._sessions(noteId));
    await this.writeTranscript(noteId, JSON.stringify(rows));
    fs.rmSync(this._backupPath(noteId), { force: true });
    this._emit(noteId, { progress: 0, error: null });
    return { success: true };
  }

  // Resolves once the queue is empty (tests and quit).
  idle() {
    return this._running ?? Promise.resolve();
  }

  _pump() {
    if (this._running) return;
    this._running = (async () => {
      while (this._state.jobs.length > 0) {
        const job = this._state.jobs[0];
        const abort = new AbortController();
        this._current = { noteId: job.noteId, abort };
        this._emit(job.noteId, { progress: 0, error: null });
        try {
          await this._run(job, abort.signal);
          this._emit(job.noteId, { progress: 1, error: null });
        } catch (error) {
          if (!abort.signal.aborted) {
            debugLogger.warn(
              "Meeting re-transcription failed",
              { noteId: job.noteId, error: error.message },
              "meeting"
            );
            this._statuses.set(job.noteId, { progress: 0, error: errorCode(error) });
          }
        } finally {
          this._current = null;
          this._state.jobs = this._state.jobs.filter((queued) => queued !== job);
          this._save();
          this.onStatus(this.getStatus(job.noteId));
        }
      }
    })().finally(() => {
      this._running = null;
    });
  }

  async _waitUntil(condition, signal) {
    while (!condition()) {
      if (signal.aborted) throw failure("CANCELLED", "Cancelled");
      await new Promise((resolve) => setTimeout(resolve, this.waitMs));
    }
  }

  // A meeting that starts while this runs gets the computer: the job pauses
  // between steps until it ends.
  async _yieldToLiveMeeting(signal) {
    await this._waitUntil(() => !this.isMeetingRecording(), signal);
  }

  async _run(job, signal) {
    const { noteId, options } = job;
    // The live meeting gets the computer first, and a take still being written
    // is read once it is complete.
    await this._yieldToLiveMeeting(signal);
    const recordings = this._recordingsOf(job);
    if (recordings.length === 0) throw failure("NO_AUDIO", "The meeting's audio is gone");
    await this._waitUntil(() => recordings.every((r) => !this.isFileBusy(r.filePath)), signal);

    const note = this.readNote(noteId);
    if (!note || note.deleted_at) throw failure("NOTE_GONE", "The note is gone");
    const sessions = this._sessions(noteId);
    // Old rows on the files' timeline (epoch ms), for cutting turns and placing
    // a file with no stored start.
    const oldRowsAtStart = placeOnTimeline(parseRows(note.transcript), sessions).rows;

    const totalSeconds = recordings.reduce((sum, r) => sum + (r.durationSeconds ?? 0), 0);
    let doneSeconds = 0;
    // Each take weighs its length; within a take, `fraction` runs 0..1.
    const progressOf = (seconds) => (fraction) => {
      if (totalSeconds > 0) {
        const done = doneSeconds + Math.min(1, fraction) * seconds;
        this._emit(noteId, { progress: Math.min(0.99, done / totalSeconds) });
      }
    };

    const takes = [];
    const centroids = new Map();
    for (const recording of recordings) {
      if (signal.aborted) throw failure("CANCELLED", "Cancelled");
      const known = this._state.starts[takeKey(recording.filePath)];
      const approxStart = this._takeStart(recording);
      const take = await this._transcribeTake(recording, {
        options,
        numSpeakers: note.expected_speaker_count ?? null,
        oldRows: oldRowsAtStart,
        approxStart,
        signal,
        centroids,
        progress: progressOf(recording.durationSeconds ?? 0),
      });
      doneSeconds += recording.durationSeconds ?? 0;
      take.startedAtMs = Number.isFinite(known)
        ? known
        : refineTakeStart(oldRowsAtStart, take.turns, approxStart);
      takes.push(take);
    }

    await this._waitUntil(() => !this.isNoteRecording(noteId), signal);
    // Merged with the transcript as it is now: names given while this ran count.
    const current = this.readNote(noteId);
    if (!current || current.deleted_at) throw failure("NOTE_GONE", "The note is gone");
    const result = buildRetranscribedTranscript({
      oldRows: parseRows(current.transcript),
      sessions,
      takes,
      centroids,
      noteVoices: this.getNoteVoices(noteId) ?? [],
      similarity: this.similarity,
      speakerIndexBase: this.speakerIndexBase(noteId),
    });
    if (signal.aborted) throw failure("CANCELLED", "Cancelled");
    if (result.skippedTakes.length === takes.length) {
      throw failure("TOO_LITTLE_SPEECH", "The re-run heard less than the live transcript");
    }

    fs.mkdirSync(this.backupDir, { recursive: true });
    const used = takes.filter(
      (take) => !result.skippedTakes.some((skipped) => skipped.startedAtMs === take.startedAtMs)
    );
    const backup = addToLiveBackup(
      this._readBackup(noteId),
      used,
      result.replacedRows,
      result.replacedTimes
    );
    fs.writeFileSync(this._backupPath(noteId), JSON.stringify(backup));
    await this.writeTranscript(noteId, JSON.stringify(result.rows));

    const newVoices = {};
    for (const [cluster, speakerId] of result.speakerByCluster) {
      const voice = centroids.get(cluster);
      if (voice && result.newSpeakerIds.includes(speakerId) && !newVoices[speakerId]) {
        newVoices[speakerId] = voice;
      }
    }
    if (Object.keys(newVoices).length > 0) {
      this.saveNoteVoices(noteId, newVoices);
      await this.applyProfiles(noteId, newVoices);
    }
    debugLogger.info(
      "Meeting re-transcribed",
      {
        noteId,
        recordings: takes.length,
        skippedRecordings: result.skippedTakes.length,
        rows: result.rows.length,
        speakers: new Set(result.rows.map((row) => row.speaker).filter(Boolean)).size,
      },
      "meeting"
    );
    if (result.skippedTakes.length > 0) {
      this._statuses.set(noteId, { progress: 1, error: "PARTLY_KEPT" });
    }
  }

  async _transcribeTake(recording, context) {
    const { options, numSpeakers, oldRows, approxStart, signal, centroids, progress } = context;
    const key = takeKey(recording.filePath);
    const wavs = {};
    try {
      for (const { channel, index } of CHANNELS) {
        wavs[channel] = path.join(
          this.tempDir,
          `ow-retranscribe-${process.pid}-${Date.now()}-${channel}.wav`
        );
        await this.decodeChannel(recording.filePath, index, wavs[channel], signal);
      }
      progress(DECODE_SHARE);
      const frames = {
        mic: audibleFrames(wavs.mic, MEETING_MIC_ACTIVITY_RMS),
        system: audibleFrames(wavs.system, MEETING_SYSTEM_ACTIVITY_RMS),
      };
      const durationMs = Math.max(frames.mic.length, frames.system.length) * FRAME_SECONDS * 1000;
      const isCall = isCallAudio(frames.system);
      const sides = isCall ? [...CHANNELS].reverse() : CHANNELS.filter((c) => c.channel === "mic");

      const sideShare = (1 - DECODE_SHARE) / sides.length;
      const turns = [];
      const sideVoices = { mic: new Map(), system: new Map() };
      for (const [sideIndex, { channel }] of sides.entries()) {
        const sideStart = DECODE_SHARE + sideIndex * sideShare;
        const regions = speechRegions(frames[channel]);
        if (regions.length === 0) continue;
        const clusterOf = (speaker) => `${key}:${channel}:${speaker ?? "all"}`;
        await this._yieldToLiveMeeting(signal);
        let segments = null;
        if (this.diarize) {
          const diarized = await this.diarize(wavs[channel], { numSpeakers, signal });
          if (signal.aborted) throw failure("CANCELLED", "Cancelled");
          if (diarized?.segments?.length) {
            segments = diarized.segments;
            for (const [speaker, voice] of diarized.centroids ?? []) {
              sideVoices[channel].set(clusterOf(speaker), voice);
            }
          }
        }
        // One voice for a side that wasn't split, so names carry over and the
        // echo check below can compare it.
        if (!segments) segments = regions.map((region) => ({ ...region, speaker: "all" }));
        if (sideVoices[channel].size === 0 && typeof this.extractCentroids === "function") {
          try {
            const voices = await this.extractCentroids(wavs[channel], segments, signal);
            for (const [speaker, voice] of voices ?? []) {
              sideVoices[channel].set(clusterOf(speaker), voice);
            }
          } catch (error) {
            debugLogger.warn("Speaker voices unavailable", { error: error.message }, "meeting");
          }
        }
        let sideTurns = segmentsToTurns(segments).map((turn) => ({
          ...turn,
          channel,
          cluster: clusterOf(turn.speaker),
        }));
        if (channel === "mic" && isCall) {
          sideTurns = this._dropEchoVoices(sideTurns, sideVoices);
        }
        sideTurns = splitTurnsAtLocks(sideTurns, oldRows, approxStart);
        progress(sideStart + sideShare * DIARIZE_SHARE);
        const speechSeconds = sideTurns.reduce((sum, turn) => sum + (turn.end - turn.start), 0);
        let heardSeconds = 0;
        await this._transcribeTurns(wavs[channel], sideTurns, options, signal, (seconds) => {
          heardSeconds += seconds;
          const share = speechSeconds > 0 ? heardSeconds / speechSeconds : 1;
          progress(sideStart + sideShare * (DIARIZE_SHARE + (1 - DIARIZE_SHARE) * share));
        });
        turns.push(...sideTurns);
      }
      for (const voices of Object.values(sideVoices)) {
        for (const [cluster, voice] of voices) centroids.set(cluster, voice);
      }
      return {
        durationMs,
        isCall,
        turns: isCall ? dropMicEchoTurns(turns) : turns,
      };
    } finally {
      for (const wav of Object.values(wavs)) fs.rmSync(wav, { force: true });
    }
  }

  // A microphone voice that is one of the remote voices, heard through the
  // speakers, is dropped whole.
  _dropEchoVoices(micTurns, sideVoices) {
    if (typeof this.similarity !== "function" || sideVoices.system.size === 0) return micTurns;
    const echoes = new Set();
    for (const [cluster, voice] of sideVoices.mic) {
      for (const remote of sideVoices.system.values()) {
        if (this.similarity(voice, remote) >= ECHO_VOICE_SIMILARITY) echoes.add(cluster);
      }
    }
    if (echoes.size > 0) {
      debugLogger.debug("Dropping echoed microphone voices", { count: echoes.size }, "meeting");
    }
    return micTurns.filter((turn) => !echoes.has(turn.cluster));
  }

  async _transcribeTurns(wavPath, turns, options, signal, onTurn) {
    const clips = turns.map((turn) =>
      readPcm(wavPath, Math.max(0, turn.start - TURN_PAD_SECONDS), turn.end + TURN_PAD_SECONDS)
    );
    // Each speaker's language from all of their turns, so one short word in
    // another language doesn't switch them.
    const languages = new Map();
    if (typeof this.detectLanguage === "function") {
      const votes = new Map();
      for (const [index, turn] of turns.entries()) {
        const detected = await this.detectLanguage(clips[index], {
          allowed: options.allowedLanguages,
        });
        votes.set(turn.cluster, [...(votes.get(turn.cluster) ?? []), detected?.language]);
      }
      for (const [cluster, values] of votes) {
        languages.set(cluster, majority(values.filter(isLanguageCode)));
      }
    }
    for (const [index, turn] of turns.entries()) {
      await this._yieldToLiveMeeting(signal);
      const result = await this.transcribe(pcm16ToWav(clips[index], SAMPLE_RATE, 1), {
        provider: options.provider,
        model: options.model,
        language: languages.get(turn.cluster) ?? options.language,
        signal,
      });
      if (result && result.success === false && result.code !== "NO_SPEECH_DETECTED") {
        throw failure(
          result.code?.startsWith?.("POLICY_") ? "POLICY" : "TRANSCRIPTION_FAILED",
          result.error || result.message || "Transcription failed"
        );
      }
      turn.text = result?.success === false ? "" : String(result?.text ?? "").trim();
      onTurn(turn.end - turn.start);
    }
  }
}

function parseRows(transcript) {
  if (!transcript) return [];
  try {
    const parsed = JSON.parse(transcript);
    return Array.isArray(parsed) ? parsed.filter((row) => row && typeof row.text === "string") : [];
  } catch {
    // A plain-text transcript has no rows to keep apart.
    return [];
  }
}

module.exports = {
  MeetingRetranscriber,
  liveBackupFile,
  segmentsToTurns,
  speechRegions,
  takeKey,
  startFromFileName,
  oggOpusDurationSeconds,
};
