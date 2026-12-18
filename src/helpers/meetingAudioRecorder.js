const { spawn } = require("child_process");
const fs = require("fs");
const debugLogger = require("./debugLogger");
const { getFFmpegPath } = require("./ffmpegUtils");

const SAMPLE_RATE = 24000;
const BYTES_PER_SAMPLE = 2;
// A chunk that starts this far past its channel's last sample is a pause in the
// capture, written as silence. Anything closer is delivery jitter.
const GAP_MS = 300;
// How far behind real time a channel may run before the file stops waiting for
// it. Also how long an inferred pause can still be taken back.
const GRACE_MS = 2000;
const DRAIN_INTERVAL_MS = 500;
// Stereo speech at about 0.4 MB per minute; each channel still decodes as a
// clean 24 kHz mono track for a later transcription.
const BITRATE = "48k";
// Takes in a row that ended without keeping any audio (FFmpeg missing, the disk
// full) before the meeting goes on unrecorded. A take that kept audio made
// progress, so a long meeting restarts as often as it needs.
const MAX_EMPTY_TAKES_IN_A_ROW = 2;

// Places the microphone and system-audio tracks of a meeting on one timeline
// and hands them back as interleaved stereo PCM (left mic, right system).
// Positions are samples since the first chunk's capture time.
function createStereoTimeline({ sampleRate = SAMPLE_RATE, gapMs = GAP_MS } = {}) {
  const gapSamples = Math.round((gapMs * sampleRate) / 1000);
  const toSamples = (ms) => Math.round((ms * sampleRate) / 1000);
  // `end` is where the channel's next sample goes; `pending` holds what is not
  // written out yet, as { gap: samples } or { data: Buffer }.
  const channels = { mic: { end: 0, pending: [] }, system: { end: 0, pending: [] } };
  let startedAt = null;
  let emitted = 0;

  // Delivery only bounds capture time from above: after a stall a backlog
  // arrives faster than real time, so a pause inferred from the first late
  // chunk was no pause. Take the newest inferred silence back first.
  const trimPendingGaps = (channel, samples) => {
    for (let i = channel.pending.length - 1; i >= 0 && samples > 0; i--) {
      const segment = channel.pending[i];
      if (segment.gap === undefined) continue;
      const cut = Math.min(segment.gap, samples);
      segment.gap -= cut;
      channel.end -= cut;
      samples -= cut;
      if (segment.gap === 0) channel.pending.splice(i, 1);
    }
  };

  const take = (channel, samples, upTo) => {
    const out = Buffer.alloc(samples * BYTES_PER_SAMPLE);
    let filled = 0;
    while (filled < samples && channel.pending.length > 0) {
      const segment = channel.pending[0];
      const want = samples - filled;
      if (segment.gap !== undefined) {
        const used = Math.min(segment.gap, want);
        segment.gap -= used;
        filled += used;
        if (segment.gap === 0) channel.pending.shift();
        continue;
      }
      const available = segment.data.length / BYTES_PER_SAMPLE;
      const used = Math.min(available, want);
      segment.data.copy(out, filled * BYTES_PER_SAMPLE, 0, used * BYTES_PER_SAMPLE);
      filled += used;
      if (used === available) channel.pending.shift();
      else segment.data = segment.data.subarray(used * BYTES_PER_SAMPLE);
    }
    // A channel with nothing for this stretch was not capturing: it is silent
    // here, and whatever it sends next comes after.
    if (channel.end < upTo) channel.end = upTo;
    return out;
  };

  const emitUpTo = (position) => {
    const samples = position - emitted;
    if (samples <= 0) return Buffer.alloc(0);
    const mic = take(channels.mic, samples, position);
    const system = take(channels.system, samples, position);
    const out = Buffer.alloc(samples * BYTES_PER_SAMPLE * 2);
    for (let i = 0; i < samples; i++) {
      const from = i * BYTES_PER_SAMPLE;
      mic.copy(out, from * 2, from, from + BYTES_PER_SAMPLE);
      system.copy(out, from * 2 + BYTES_PER_SAMPLE, from, from + BYTES_PER_SAMPLE);
    }
    emitted = position;
    return out;
  };

  const lastSample = () => Math.max(channels.mic.end, channels.system.end);

  return {
    get startedAt() {
      return startedAt;
    },
    get durationMs() {
      return (lastSample() * 1000) / sampleRate;
    },
    // `startAt` is the wall-clock time of the buffer's first sample.
    write(source, buffer, startAt) {
      const channel = channels[source];
      const samples = Math.floor(buffer.length / BYTES_PER_SAMPLE);
      if (!channel || samples === 0 || !Number.isFinite(startAt)) return;
      startedAt ??= startAt;
      const target = toSamples(startAt - startedAt);
      if (target > channel.end + gapSamples) {
        channel.pending.push({ gap: target - channel.end });
        channel.end = target;
      } else if (target < channel.end) {
        trimPendingGaps(channel, channel.end - target);
      }
      channel.pending.push({ data: buffer.subarray(0, samples * BYTES_PER_SAMPLE) });
      channel.end += samples;
    },
    // Everything older than `graceMs` at `now`; a channel still behind that is
    // written as silence.
    drain(now, graceMs = GRACE_MS) {
      if (startedAt === null) return Buffer.alloc(0);
      return emitUpTo(Math.min(lastSample(), toSamples(now - graceMs - startedAt)));
    },
    flush() {
      return emitUpTo(lastSample());
    },
  };
}

// One meeting recording: stereo PCM streamed into the bundled FFmpeg and
// written as Ogg Opus while the meeting runs. Ogg is cut into self-contained
// pages, so a file whose writer was killed still plays up to its last page, and
// FFmpeg finishes the file by itself when the app's end of the pipe closes.
class MeetingAudioRecorder {
  // `onUnexpectedEnd` hears of an encoder that ended before stop() asked it to.
  constructor(filePath, { now = Date.now, spawnProcess = spawn, onUnexpectedEnd = null } = {}) {
    this.filePath = filePath;
    this._now = now;
    this._onUnexpectedEnd = onUnexpectedEnd;
    this._sentBytes = 0;
    this._timeline = createStereoTimeline();
    this._failed = false;
    this._closed = new Promise((resolve) => {
      this._resolveClosed = resolve;
    });
    try {
      this._process = spawnProcess(
        getFFmpegPath(),
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-f",
          "s16le",
          "-ar",
          String(SAMPLE_RATE),
          "-ac",
          "2",
          "-i",
          "pipe:0",
          "-c:a",
          "libopus",
          "-b:a",
          BITRATE,
          "-application",
          "voip",
          "-flush_packets",
          "1",
          "-f",
          "ogg",
          "-y",
          filePath,
        ],
        { stdio: ["pipe", "ignore", "pipe"] }
      );
    } catch (error) {
      this._fail(error);
      return;
    }
    let stderr = "";
    this._process.stderr?.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    this._process.stdin.on("error", (error) => this._fail(error));
    this._process.on("error", (error) => this._fail(error));
    this._process.on("close", (code) => {
      if (code !== 0) this._fail(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
      this._resolveClosed();
    });
    this._drainTimer = setInterval(
      () => this._send(this._timeline.drain(this._now())),
      DRAIN_INTERVAL_MS
    );
    this._drainTimer.unref?.();
  }

  _fail(error) {
    if (this._failed) return;
    this._failed = true;
    clearInterval(this._drainTimer);
    debugLogger.warn("Meeting audio recording failed", { error: error.message }, "audio-storage");
    this._resolveClosed();
    if (!this._stopping) this._onUnexpectedEnd?.(error);
  }

  // Anything FFmpeg was handed is a playable file once it holds an audio page,
  // however its encoder ended.
  get receivedAudio() {
    return this._sentBytes > 0;
  }

  _send(pcm) {
    if (this._failed || pcm.length === 0) return;
    this._sentBytes += pcm.length;
    this._process.stdin.write(pcm);
  }

  // `capturedAt` is the first sample's wall-clock time when the capture knows
  // it; otherwise the chunk is taken to end now.
  write(source, buffer, capturedAt) {
    if (this._failed || this._stopping) return;
    const durationMs = (buffer.length / BYTES_PER_SAMPLE / SAMPLE_RATE) * 1000;
    this._timeline.write(
      source,
      buffer,
      Number.isFinite(capturedAt) ? capturedAt : this._now() - durationMs
    );
  }

  // Resolves once the file is complete on disk.
  async stop() {
    if (!this._stopping) {
      this._stopping = true;
      clearInterval(this._drainTimer);
      if (!this._failed) {
        this._send(this._timeline.flush());
        this._process.stdin.end();
      }
    }
    await this._closed;
    return {
      success:
        this._timeline.startedAt !== null &&
        (!this._failed || (this.receivedAudio && hasAudioPages(this.filePath))),
      path: this.filePath,
      durationMs: this._timeline.durationMs,
      startedAt: this._timeline.startedAt,
    };
  }
}

// An Ogg Opus file opens with two header pages; a third holds audio.
function hasAudioPages(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(64 * 1024);
    const read = fs.readSync(fd, head, 0, head.length, 0);
    let pages = 0;
    for (let at = head.indexOf("OggS"); at !== -1 && at < read; at = head.indexOf("OggS", at + 4)) {
      if (++pages >= 3) return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// One meeting's recording on disk, one file per take. A take whose encoder ends
// mid-meeting keeps what it wrote, and the rest of the meeting goes to a new
// take of the same note.
class MeetingAudioSession {
  constructor({
    storage,
    noteId,
    sessionId,
    createRecorder = (filePath, options) => new MeetingAudioRecorder(filePath, options),
    onChanged = () => {},
    onRestarted = () => {},
    onStopped = () => {},
    // Hears where a kept take lies on the clock: its file and its first sample's time.
    onTakeSaved = () => {},
  }) {
    this._storage = storage;
    this.noteId = noteId;
    this._sessionId = sessionId;
    this._createRecorder = createRecorder;
    this._onChanged = onChanged;
    this._onRestarted = onRestarted;
    this._onStopped = onStopped;
    this._onTakeSaved = onTakeSaved;
    this._emptyTakesInARow = 0;
    this._restarted = false;
    this._takes = [];
    this._current = null;
    this._finishing = false;
    this._settled = false;
    this._openTake();
  }

  // Files the meeting still holds: no delete or sweep may take them until the
  // recording ends, so a note deleted mid-meeting can hand them to its copy.
  get protectedPaths() {
    return this._settled ? [] : this._takes.map((take) => take.recorder.filePath);
  }

  get filePaths() {
    return this._takes.map((take) => take.recorder.filePath);
  }

  write(source, buffer, capturedAt) {
    this._current?.recorder.write(source, buffer, capturedAt);
  }

  // The recording went on in a copy of its note: every take follows. A rename
  // that fails here (Windows won't rename an open file) is made again as the
  // take settles.
  moveToNote(noteId) {
    this.noteId = noteId;
    for (const take of this._takes) this._fileUnderNote(take);
  }

  // Resolves once every take is complete on disk, or deleted when `keep` is
  // false (a start that failed) or the take holds no audio.
  async finish({ keep = true } = {}) {
    this._finishing = true;
    this._current = null;
    for (const take of this._takes) take.settling ??= this._settle(take);
    await Promise.all(this._takes.map((take) => take.settling));
    if (!keep) {
      for (const take of this._takes) this._delete(take);
      this._onChanged(this.noteId);
    }
    this._settled = true;
  }

  _openTake() {
    const filePath = this._storage.createMeetingAudioPath(
      this.noteId,
      this._sessionId,
      new Date(),
      this._takes.length + 1
    );
    const take = { recorder: null, settling: null };
    take.recorder = this._createRecorder(filePath, {
      onUnexpectedEnd: () => this._takeEnded(take),
    });
    this._takes.push(take);
    this._current = take;
  }

  // The user hears once that the rest goes to another recording, and once if
  // saving stops for the rest of the meeting; the transcript goes on either way.
  async _takeEnded(take) {
    if (this._finishing || this._current !== take) return;
    this._current = null;
    take.settling = this._settle(take);
    const kept = await take.settling;
    if (this._finishing) return;
    this._emptyTakesInARow = kept ? 0 : this._emptyTakesInARow + 1;
    if (this._emptyTakesInARow >= MAX_EMPTY_TAKES_IN_A_ROW) {
      this._onStopped(this.noteId);
      return;
    }
    this._openTake();
    if (!this._restarted) {
      this._restarted = true;
      this._onRestarted(this.noteId);
    }
  }

  // Answers whether the take kept any audio.
  async _settle(take) {
    const result = await take.recorder.stop();
    if (result.success) {
      this._fileUnderNote(take);
      this._onTakeSaved(take.recorder.filePath, result.startedAt);
    } else this._delete(take);
    this._onChanged(this.noteId);
    return result.success;
  }

  _fileUnderNote(take) {
    try {
      take.recorder.filePath = this._storage.moveMeetingAudioToNote(
        take.recorder.filePath,
        this.noteId
      );
    } catch (error) {
      debugLogger.warn(
        "Could not rename a meeting recording to its note",
        { error: error.message, noteId: this.noteId },
        "audio-storage"
      );
    }
  }

  _delete(take) {
    try {
      fs.unlinkSync(take.recorder.filePath);
    } catch (error) {
      if (error.code !== "ENOENT") {
        debugLogger.warn(
          "Could not delete a meeting recording",
          { error: error.message },
          "audio-storage"
        );
      }
    }
  }
}

module.exports = {
  MeetingAudioRecorder,
  MeetingAudioSession,
  createStereoTimeline,
  hasAudioPages,
  MAX_EMPTY_TAKES_IN_A_ROW,
};
