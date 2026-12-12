const { spawn } = require("child_process");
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
  constructor(filePath, { now = Date.now, spawnProcess = spawn } = {}) {
    this.filePath = filePath;
    this._now = now;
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
  }

  _send(pcm) {
    if (this._failed || pcm.length === 0) return;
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
      success: !this._failed && this._timeline.startedAt !== null,
      path: this.filePath,
      durationMs: this._timeline.durationMs,
    };
  }
}

module.exports = { MeetingAudioRecorder, createStereoTimeline };
