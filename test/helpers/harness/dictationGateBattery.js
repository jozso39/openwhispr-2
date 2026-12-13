// The independent tester's battery for the dictation speech gate (PR #1),
// shared by dictationSpeechGateBattery.test.js: short words and sentences
// spoken by the macOS `say` voices, placed in the capture conditions a
// dictation meets (quiet speech, hotkey clicks, the app's start cue, typing, a
// fan), plus synthetic non-speech the gate must ignore.
//
// The voices' audio is generated on this machine into the gitignored
// test/fixtures/silence-local/say/ and never committed: Apple's licence for
// the system voices does not cover redistributing their output.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const RATE = 16000;
const n = (seconds) => Math.round(seconds * RATE);
const db = (value) => 10 ** (value / 20);

// ---- base utterances -----------------------------------------------------------
const WORDS = {
  cs: [
    ["ano", "ano"],
    ["ne", "ne"],
    ["jo", "jo"],
    ["dobre", "dobře"],
    ["ok", "ok"],
    ["tak", "tak"],
    ["co", "co"],
    ["to", "to"],
    ["uz", "už"],
    ["tri", "tři"],
    ["pet", "pět"],
    ["dva", "dva"],
    ["jedna", "jedna"],
    ["sto", "sto"],
    ["sest", "šest"],
    ["diky", "díky"],
    ["stop", "stop"],
    ["hm", "hm"],
    ["ja", "já"],
    ["nic", "nic"],
  ],
  sk: [
    ["ano", "áno"],
    ["nie", "nie"],
    ["hej", "hej"],
    ["dobre", "dobre"],
    ["ok", "ok"],
    ["tak", "tak"],
    ["co", "čo"],
    ["to", "to"],
    ["uz", "už"],
    ["tri", "tri"],
    ["pat", "päť"],
    ["dva", "dva"],
    ["jeden", "jeden"],
    ["sto", "sto"],
    ["sest", "šesť"],
    ["vdaka", "vďaka"],
    ["stop", "stop"],
    ["hm", "hm"],
    ["ja", "ja"],
    ["nic", "nič"],
  ],
  en: [
    ["yes", "yes"],
    ["no", "no"],
    ["ok", "ok"],
    ["okay", "okay"],
    ["five", "five"],
    ["two", "two"],
    ["six", "six"],
    ["stop", "stop"],
    ["go", "go"],
    ["hi", "hi"],
    ["it", "it"],
    ["up", "up"],
    ["yep", "yep"],
    ["nope", "nope"],
    ["eight", "eight"],
  ],
};
const WHISPERED = [
  ["yes", "yes"],
  ["no", "no"],
  ["okay", "okay"],
  ["five", "five"],
  ["stop", "stop"],
  ["ano", "ah no"],
  ["jo", "yo"],
  ["ne", "neh"],
  ["dobre", "dobzhe"],
];
const SENTENCES = [
  ["cs", "Zuzana", "sent-schuzka", "Zítra ráno mám schůzku v devět hodin.", 180, [1, 0.75]],
  ["cs", "Zuzana", "sent-kratka", "Pošli mi to prosím.", 200, [1, 0.75]],
  ["sk", "Laura", "sent-stretnutie", "Zajtra ráno mám stretnutie o deviatej.", 180, [1, 0.75]],
  ["sk", "Laura", "sent-kratka", "Pošli mi to prosím.", 200, [1]],
  ["en", "Samantha", "sent-meeting", "I have a meeting tomorrow at nine.", 180, [1]],
  ["en", "Daniel", "sent-meeting", "I have a meeting tomorrow at nine.", 180, [1]],
  ["wh", "Whisper", "sent-meeting", "I have a meeting tomorrow at nine.", 180, [1]],
];

// Every utterance the battery speaks. `rates` limits the words to those speaking
// rates (180, 280, 380 words a minute); `-low` is the same voice lowered by 0.75.
function utterances({ rates = [180, 280, 380] } = {}) {
  const list = [];
  const voices = [
    ["cs", "Zuzana", WORDS.cs],
    ["sk", "Laura", WORDS.sk],
    ["en", "Samantha", WORDS.en],
    ["en", "Daniel", WORDS.en],
  ];
  for (const [lang, voice, words] of voices) {
    for (const [slug, text] of words) {
      for (const rate of rates) {
        for (const pitch of [1, 0.75]) {
          list.push({ kind: "word", lang, voice, slug, text, rate, pitch });
        }
      }
    }
  }
  for (const [slug, text] of WHISPERED) {
    for (const rate of [180, 280].filter((r) => rates.includes(r))) {
      list.push({
        kind: "whispered-word",
        lang: "wh",
        voice: "Whisper",
        slug,
        text,
        rate,
        pitch: 1,
      });
    }
  }
  for (const [lang, voice, slug, text, rate, pitches] of SENTENCES) {
    for (const pitch of pitches)
      list.push({ kind: "sentence", lang, voice, slug, text, rate, pitch });
  }
  return list.map((u) => ({
    ...u,
    name: `${u.lang}-${u.voice.toLowerCase()}-${u.slug}-r${u.rate}${u.pitch === 1 ? "" : "-low"}`,
  }));
}

const sayAvailable = () => {
  if (process.platform !== "darwin") return false;
  try {
    execFileSync("which", ["say"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const TRIM =
  "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0,areverse," +
  "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0,areverse";

// Speaks the utterance with `say` into dir (once; later runs reuse the file):
// 16 kHz mono PCM16, silence trimmed at both ends. Returns the path, or null
// when this Mac does not have the voice.
function generateUtterance(utterance, dir) {
  const file = path.join(dir, `${utterance.name}.wav`);
  if (fs.existsSync(file)) return file;
  const ffmpeg = require("ffmpeg-static");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "openwhispr-say-"));
  try {
    const aiff = path.join(tmp, "x.aiff");
    try {
      execFileSync(
        "say",
        ["-v", utterance.voice, "-r", String(utterance.rate), "-o", aiff, utterance.text],
        {
          stdio: "ignore",
        }
      );
    } catch {
      return null;
    }
    const filter =
      utterance.pitch === 1
        ? TRIM
        : `asetrate=16000*${utterance.pitch},aresample=16000,atempo=1/${utterance.pitch},${TRIM}`;
    const wav = path.join(tmp, "x.wav");
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-i",
      aiff,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "pcm_s16le",
      wav,
    ]);
    execFileSync(ffmpeg, [
      "-v",
      "error",
      "-y",
      "-i",
      wav,
      "-af",
      filter,
      "-ac",
      "1",
      "-ar",
      "16000",
      "-c:a",
      "pcm_s16le",
      file,
    ]);
    return file;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function readWav(file) {
  const bytes = fs.readFileSync(file);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("ascii", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    if (id === "data") {
      const data = bytes.subarray(offset + 8, Math.min(bytes.length, offset + 8 + size));
      const pcm = new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
      return Float32Array.from(pcm, (v) => v / 32768);
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${file}`);
}

const toPcm16 = (track) =>
  Int16Array.from(track, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));

// ---- synthetic sounds ------------------------------------------------------------
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
}
const peakOf = (t) => t.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const toPeak = (t, peakDb) => {
  const scale = db(peakDb) / (peakOf(t) || 1);
  return t.map((v) => v * scale);
};

function white(length, rmsDb, seed) {
  const next = rng(seed);
  const g = db(rmsDb) * Math.sqrt(3);
  return Float32Array.from({ length }, () => g * next());
}
// Brownish fan noise: leaky integration of white noise, set to an RMS level.
function fan(length, rmsDb, seed) {
  const next = rng(seed);
  const out = new Float32Array(length);
  let y = 0;
  let sum = 0;
  for (let i = 0; i < length; i += 1) {
    y = 0.985 * y + next();
    out[i] = y;
    sum += y * y;
  }
  const g = db(rmsDb) / Math.sqrt(sum / length);
  return out.map((v) => v * g);
}
function addAt(target, track, start) {
  for (let i = Math.max(0, -start); i < track.length && start + i < target.length; i += 1) {
    target[start + i] += track[i];
  }
  return target;
}
// A key or mouse click: a broadband burst (4 ms decay) on a short low thump.
function click(peakDb, seed) {
  const next = rng(seed);
  const out = new Float32Array(n(0.06));
  for (let i = 0; i < out.length; i += 1) {
    const t = i / RATE;
    out[i] =
      next() * Math.exp(-t / 0.004) + 0.6 * Math.sin(2 * Math.PI * 140 * t) * Math.exp(-t / 0.015);
  }
  return toPeak(out, peakDb);
}
// The app's cue as dictationCues.js schedules it: sine notes of 90 ms, 25 ms
// apart, linear 15 ms attack, exponential ramp down.
const START_CUE = [523.25, 659.25];
const STOP_CUE = [587.33, 440];
function appCue(frequencies, peakDb) {
  const note = n(0.09);
  const gap = n(0.025);
  const attack = n(0.015);
  const MAX = 0.2;
  const MIN = 0.0001;
  const out = new Float32Array(frequencies.length * (note + gap));
  frequencies.forEach((frequency, k) => {
    for (let i = 0; i < note; i += 1) {
      const envelope =
        i < attack
          ? MIN + ((MAX - MIN) * i) / attack
          : MAX * (MIN / MAX) ** ((i - attack) / (note - attack));
      out[k * (note + gap) + i] = envelope * Math.sin((2 * Math.PI * frequency * i) / RATE);
    }
  });
  return toPeak(out, peakDb);
}
function lowpass(track, cutoffHz) {
  const a = Math.exp((-2 * Math.PI * cutoffHz) / RATE);
  const out = new Float32Array(track.length);
  let y = 0;
  for (let i = 0; i < track.length; i += 1) {
    y = (1 - a) * track[i] + a * y;
    out[i] = y;
  }
  return out;
}
const ROOM_DB = -62;
const room = (seconds, seed) => white(n(seconds), ROOM_DB, seed);
function place(voice, { lead = 0.35, tail = 0.35, peakDb = -12, seed = 1 } = {}) {
  const track = room(lead + tail + voice.length / RATE, seed);
  addAt(track, toPeak(voice, peakDb), n(lead));
  return track;
}
function typing(track, peakDb, seed, perSecond = 7) {
  const next = rng(seed);
  for (
    let at = n(0.03);
    at < track.length;
    at += Math.round((RATE / perSecond) * (1 + 0.5 * next()))
  ) {
    addAt(track, click(peakDb + 3 * next(), at), at);
  }
  return track;
}
const hotkeyClicks = (track, peakDb, seed) => {
  addAt(track, click(peakDb, seed), n(0.05));
  addAt(track, click(peakDb, seed + 1), track.length - n(0.11));
  return track;
};
// Breathing: band-limited noise under a slow in-and-out envelope.
function breath(seconds, peakDb, seed) {
  const noise = white(n(seconds), -10, seed);
  const low = lowpass(noise, 400);
  const band = lowpass(noise, 2500).map((v, i) => v - low[i]);
  for (let i = 0; i < band.length; i += 1) {
    const phase = ((i / RATE) % 3.2) / 3.2;
    const env =
      phase < 0.4
        ? Math.sin((Math.PI * phase) / 0.4)
        : phase < 0.5
          ? 0
          : Math.sin((Math.PI * (phase - 0.5)) / 0.5) ** 2;
    band[i] *= env;
  }
  return toPeak(band, peakDb);
}
// A cough: sharp noise bursts with a short voiced tail.
function cough(peakDb, seed) {
  const out = new Float32Array(n(1.4));
  const next = rng(seed);
  for (const at of [0.15, 0.55, 0.9]) {
    const burst = new Float32Array(n(0.28));
    for (let i = 0; i < burst.length; i += 1) {
      const t = i / RATE;
      burst[i] =
        next() * Math.exp(-t / 0.05) +
        0.5 * Math.sin(2 * Math.PI * (160 - 200 * t) * t) * Math.exp(-t / 0.09);
    }
    addAt(out, lowpass(burst, 3200), n(at));
  }
  return toPeak(out, peakDb);
}

// ---- conditions -------------------------------------------------------------------
// Each builds a recording around one utterance and says where in it the app
// started its start cue (startCueMs, as audioManager.markStartCue records it).
// Cues are on by default, so a recording without an audible cue still carries a
// mark near its start, as in the app.
const CONDITIONS = {
  clean: (v, s) => ({ track: place(v, { seed: s }) }),
  "quiet-30dB": (v, s) => ({ track: place(v, { peakDb: -30, seed: s }) }),
  "quiet-40dB": (v, s) => ({ track: place(v, { peakDb: -40, seed: s }) }),
  "quiet-48dB": (v, s) => ({ track: place(v, { peakDb: -48, seed: s }) }),
  "tight-80ms-margins": (v, s) => ({ track: place(v, { lead: 0.08, tail: 0.08, seed: s }) }),
  "hotkey-clicks-6dB": (v, s) => ({ track: hotkeyClicks(place(v, { seed: s }), -6, s) }),
  "quiet-35dB+hotkey-clicks-6dB": (v, s) => ({
    track: hotkeyClicks(place(v, { peakDb: -35, seed: s }), -6, s),
  }),
  "quiet-35dB+hotkey-clicks-20dB": (v, s) => ({
    track: hotkeyClicks(place(v, { peakDb: -35, seed: s }), -20, s),
  }),
  "start-cue-then-word": (v, s) => {
    const track = place(v, { lead: 0.45, seed: s });
    const cue = appCue(START_CUE, -18);
    const at = n(0.45 - 0.05) - cue.length;
    return { track: addAt(track, cue, at), startCueMs: (at / RATE) * 1000 - 50 };
  },
  "word-starts-on-start-cue": (v, s) => ({
    track: addAt(place(v, { lead: 0.1, seed: s }), appCue(START_CUE, -18), n(0.1)),
    startCueMs: 50,
  }),
  "word-starts-on-loud-start-cue": (v, s) => ({
    track: addAt(place(v, { lead: 0.1, seed: s }), appCue(START_CUE, -6), n(0.1)),
    startCueMs: 50,
  }),
  "loud-typing-over": (v, s) => ({ track: typing(place(v, { peakDb: -18, seed: s }), -10, s) }),
  "fan-under": (v, s) => ({
    track: addAt(place(v, { peakDb: -18, seed: s }), fan(v.length + n(0.7), -38, s), 0),
  }),
};

// The tester's round-2 case: a quiet word with a quiet start cue (speakers
// turned down, so the gain raises both about 6x), the word starting with the
// cue or after it; and the same word with the mark but no cue in the room
// (headphones). Kept apart from CONDITIONS so their seeds stay as measured.
const CUE_MARK_CONDITIONS = {
  ...Object.fromEntries(
    [0, 100, 200, 400].map((ms) => [
      ms ? `quiet-36dB-${ms}ms-after-quiet-start-cue` : "quiet-36dB-on-quiet-start-cue",
      (v, s) => ({
        track: addAt(
          place(v, { lead: 0.15 + ms / 1000, peakDb: -36, seed: s }),
          appCue(START_CUE, -45),
          n(0.15)
        ),
        startCueMs: 100,
      }),
    ])
  ),
  "quiet-36dB-mark-without-cue": (v, s) => ({
    track: place(v, { lead: 0.25, peakDb: -36, seed: s }),
    startCueMs: 100,
  }),
};

// Recordings with nothing said, which the gate must ignore.
function nonSpeech() {
  const list = [];
  let seed = 9000;
  for (const peakDb of [-36, -24, -12, -3]) {
    for (const at of [0.01, 0.06, 0.2, 0.5]) {
      seed += 1;
      const track = addAt(room(2, seed), appCue(START_CUE, peakDb), n(at));
      const startCueMs = at * 1000 - 50;
      list.push({ id: `cue-start-${-peakDb}dB-at-${at}`, track: track.slice(), startCueMs });
      addAt(track, appCue(STOP_CUE, peakDb), n(1.7));
      list.push({ id: `cue-start-stop-${-peakDb}dB-at-${at}`, track, startCueMs });
    }
  }
  for (const peakDb of [-12, -25, -38]) {
    seed += 1;
    list.push({
      id: `breathing-${-peakDb}dB`,
      track: addAt(room(7, seed), breath(6.4, peakDb, seed), n(0.3)),
    });
    list.push({
      id: `cough-${-peakDb}dB`,
      track: addAt(room(2, seed), cough(peakDb, seed), n(0.3)),
    });
    list.push({ id: `typing-${-peakDb}dB`, track: typing(room(6, seed), peakDb, seed, 8) });
    const mouse = room(3, seed);
    for (const at of [0.4, 0.55, 1.6, 2.4, 2.52])
      addAt(mouse, click(peakDb, seed + at * 100), n(at));
    list.push({ id: `mouse-${-peakDb}dB`, track: mouse });
  }
  list.push(...quietStartCues(), ...shortPresses());
  return list.map((item) => ({ startCueMs: 0, ...item }));
}

// The start cue at a low speaker volume, down at the level of a room's rumble,
// where no frame of it is clean enough to read as the cue (the tester's chime
// that passed at output volume 18).
function quietStartCues() {
  const list = [];
  let seed = 9500;
  for (const cueDb of [-62, -58, -54, -50, -46]) {
    for (const rumbleDb of [-72, -68, -64]) {
      for (const at of [0.05, 0.19, 0.4]) {
        seed += 1;
        const track = addAt(room(2, seed), fan(n(2), rumbleDb, seed), 0);
        list.push({
          id: `cue-quiet-${-cueDb}dB-rumble-${-rumbleDb}dB-at-${at}`,
          track: addAt(track, appCue(START_CUE, cueDb), n(at)),
        });
      }
    }
  }
  return list;
}

// Presses of 250 to 400 ms with nothing said: room, the hotkey's clicks, and
// the start cue loud or quiet over rumble.
function shortPresses() {
  const list = [];
  let seed = 9800;
  for (const ms of [250, 300, 350, 400]) {
    for (const k of [0, 1, 2]) {
      const seconds = ms / 1000;
      seed += 1;
      list.push(
        { id: `short-room-${ms}-${k}`, track: room(seconds, seed) },
        { id: `short-clicks-6dB-${ms}-${k}`, track: hotkeyClicks(room(seconds, seed), -6, seed) },
        {
          id: `short-clicks-20dB-${ms}-${k}`,
          track: hotkeyClicks(room(seconds, seed), -20, seed),
        },
        {
          id: `short-cue-${ms}-${k}`,
          track: addAt(room(seconds, seed), appCue(START_CUE, -18 - 10 * k), n(0.02)),
        },
        {
          id: `short-cue-quiet-${ms}-${k}`,
          track: addAt(
            addAt(room(seconds, seed), fan(n(seconds), -64, seed), 0),
            appCue(START_CUE, -46 - 4 * k),
            n(0.02)
          ),
        }
      );
    }
  }
  return list;
}

module.exports = {
  CONDITIONS,
  CUE_MARK_CONDITIONS,
  RATE,
  START_CUE,
  addAt,
  appCue,
  n,
  place,
  generateUtterance,
  nonSpeech,
  readWav,
  sayAvailable,
  toPcm16,
  utterances,
};
