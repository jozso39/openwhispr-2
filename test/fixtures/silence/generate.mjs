#!/usr/bin/env node
// Regenerates the committed dictation-gate fixtures (16 kHz mono PCM16 WAV):
//   node test/fixtures/silence/generate.mjs
// Everything is synthetic: seeded noise, tones and clicks built here, and speech
// from espeak-ng (`brew install espeak-ng`), whose output carries no licence
// restriction. No recording of a real person belongs in this folder: the fork is
// public. Real room recordings go in test/fixtures/silence-local/ (gitignored),
// see test/helpers/dictationSpeechGateFixtures.test.js.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { pcm16ToWav } = require("../../../src/utils/audioUtils");
const ffmpegPath = require("ffmpeg-static");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RATE = 16000;
const n = (seconds) => Math.round(seconds * RATE);
const db = (value) => 10 ** (value / 20);

// Numerical Recipes LCG, as test/helpers/harness/pcmFixtures.js: same seed, same samples.
function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 4294967296) * 2 - 1;
  };
}

const silence = (seconds) => new Float32Array(n(seconds));

function white(seconds, rmsDb, seed) {
  const next = rng(seed);
  const out = new Float32Array(n(seconds));
  // Uniform noise in [-1, 1] has RMS 1/sqrt(3).
  const gain = db(rmsDb) * Math.sqrt(3);
  for (let i = 0; i < out.length; i += 1) out[i] = gain * next();
  return out;
}

function rms(track) {
  let sum = 0;
  for (const v of track) sum += v * v;
  return Math.sqrt(sum / Math.max(1, track.length));
}

function peak(track) {
  let max = 0;
  for (const v of track) max = Math.max(max, Math.abs(v));
  return max;
}

const gain = (track, factor) => track.map((v) => v * factor);
const toRms = (track, rmsDb) => gain(track, db(rmsDb) / (rms(track) || 1));
const toPeak = (track, peakDb) => gain(track, db(peakDb) / (peak(track) || 1));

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

// A fan: low-passed noise with a slow level wobble and a faint blade tone.
function fan(seconds, rmsDb, seed) {
  const base = lowpass(lowpass(white(seconds, 0, seed), 500), 500);
  const out = new Float32Array(base.length);
  for (let i = 0; i < base.length; i += 1) {
    const t = i / RATE;
    const wobble =
      1 + 0.12 * Math.sin(2 * Math.PI * 0.7 * t) + 0.06 * Math.sin(2 * Math.PI * 2.3 * t);
    out[i] = base[i] * wobble + 0.02 * Math.sin(2 * Math.PI * 118 * t);
  }
  return toRms(out, rmsDb);
}

function hum(seconds, rmsDb) {
  const out = new Float32Array(n(seconds));
  for (let i = 0; i < out.length; i += 1) {
    const t = i / RATE;
    out[i] =
      Math.sin(2 * Math.PI * 50 * t) +
      0.5 * Math.sin(2 * Math.PI * 100 * t + 0.4) +
      0.3 * Math.sin(2 * Math.PI * 150 * t + 1.1);
  }
  return toRms(out, rmsDb);
}

function tone(seconds, frequencyHz, peakDb) {
  const out = new Float32Array(n(seconds));
  const fade = n(0.01);
  for (let i = 0; i < out.length; i += 1) {
    const edge = Math.min(1, i / fade, (out.length - 1 - i) / fade);
    out[i] = db(peakDb) * edge * Math.sin((2 * Math.PI * frequencyHz * i) / RATE);
  }
  return out;
}

// A key or mouse click: a noise transient, a short case resonance and a fainter
// room tail, so it is not unrealistically easy to tell from a syllable.
function click(peakDb, seed, { ringHz = 2800, ringMs = 12, tailMs = 90 } = {}) {
  const next = rng(seed);
  const out = new Float32Array(n(0.4));
  for (let i = 0; i < out.length; i += 1) {
    const ms = (i / RATE) * 1000;
    const transient = next() * Math.exp(-ms / 2.5);
    const ring = 0.6 * Math.sin((2 * Math.PI * ringHz * i) / RATE) * Math.exp(-ms / ringMs);
    const tail = 0.06 * next() * Math.exp(-ms / tailMs);
    out[i] = transient + ring + tail;
  }
  return toPeak(out, peakDb);
}

function chime(frequencies, peakDb) {
  const note = n(0.09);
  const gap = n(0.025);
  const out = new Float32Array(frequencies.length * (note + gap));
  frequencies.forEach((frequencyHz, k) => {
    for (let i = 0; i < note; i += 1) {
      const envelope = Math.min(1, i / n(0.015)) * Math.exp((-3 * i) / note);
      out[k * (note + gap) + i] = envelope * Math.sin((2 * Math.PI * frequencyHz * i) / RATE);
    }
  });
  return toPeak(out, peakDb);
}

// A desk bump: a low thud.
function thump(peakDb) {
  const out = new Float32Array(n(0.5));
  for (let i = 0; i < out.length; i += 1) {
    const t = i / RATE;
    out[i] = Math.sin(2 * Math.PI * 62 * t) * Math.exp(-t / 0.06);
  }
  return toPeak(out, peakDb);
}

// A cue as a laptop microphone hears it from the laptop's own speakers: the
// small speaker's distortion adds harmonics, and the room adds a reverb tail.
function throughSpeakerAndRoom(track, seed) {
  const drive = 2.5;
  const distorted = track.map((v) => Math.tanh(drive * v) / Math.tanh(drive));
  const next = rng(seed);
  const reverb = new Float32Array(n(0.4));
  for (let i = 0; i < reverb.length; i += 1) reverb[i] = next() * Math.exp(-i / n(0.08));
  const out = new Float32Array(distorted.length + reverb.length);
  for (let i = 0; i < distorted.length; i += 1) {
    out[i] += distorted[i];
    if (distorted[i] === 0) continue;
    for (let j = 0; j < reverb.length; j += 1) out[i + j] += 0.02 * distorted[i] * reverb[j];
  }
  return out;
}

function place(target, track, atSeconds) {
  const start = n(atSeconds);
  for (let i = 0; i < track.length && start + i < target.length; i += 1)
    target[start + i] += track[i];
  return target;
}

function mix(...tracks) {
  const out = new Float32Array(Math.max(...tracks.map((t) => t.length)));
  for (const track of tracks) for (let i = 0; i < track.length; i += 1) out[i] += track[i];
  return out;
}

function speech(voice, text, { wpm = 165 } = {}) {
  const wav = execFileSync("espeak-ng", ["-v", voice, "-s", String(wpm), "--stdout", text], {
    maxBuffer: 64 * 1024 * 1024,
  });
  const pcm = execFileSync(
    ffmpegPath,
    ["-v", "error", "-i", "pipe:0", "-ac", "1", "-ar", String(RATE), "-f", "s16le", "pipe:1"],
    { input: wav, maxBuffer: 64 * 1024 * 1024 }
  );
  const samples = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  let track = Float32Array.from(samples, (s) => s / 32768);
  // espeak pads its output; keep only the utterance.
  const floor = peak(track) * 0.01;
  let start = 0;
  let end = track.length;
  while (start < end && Math.abs(track[start]) < floor) start += 1;
  while (end > start && Math.abs(track[end - 1]) < floor) end -= 1;
  track = track.slice(start, end);
  return track;
}

// An utterance as a dictation would capture it: room noise before, under and after.
function spoken(track, { peakDb = -8, roomDb = -62, lead = 0.4, trail = 0.4, seed = 7 } = {}) {
  const total = lead + track.length / RATE + trail;
  const out = white(total, roomDb, seed);
  return place(out, toPeak(track, peakDb), lead);
}

function write(folder, name, track) {
  const pcm = Buffer.alloc(track.length * 2);
  for (let i = 0; i < track.length; i += 1) {
    const v = Math.max(-1, Math.min(1, track[i]));
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2);
  }
  const dir = path.join(HERE, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.wav`), pcm16ToWav(pcm));
}

const room = (seconds, seed = 3) => white(seconds, -62, seed);

// ---- must be ignored -------------------------------------------------------
const ignore = {
  "silence-digital-2s": silence(2),
  "silence-dither-3s": white(3, -90, 11),
  "noise-room-quiet-3s": white(3, -66, 12),
  "noise-room-3s": white(3, -55, 13),
  "noise-fan-low-4s": fan(4, -50, 14),
  "noise-fan-mid-4s": fan(4, -40, 15),
  "noise-fan-loud-4s": fan(4, -30, 16),
  "noise-hum-50hz-3s": mix(hum(3, -42), room(3)),
  "click-single-2s": place(room(2), click(-6, 21), 0.9),
  "click-key-at-start-and-stop-2s": place(place(room(2), click(-8, 22), 0.05), click(-8, 23), 1.55),
  "clicks-typing-4s": [
    0.3, 0.52, 0.71, 1.02, 1.2, 1.44, 1.9, 2.08, 2.31, 2.6, 2.84, 3.1, 3.33,
  ].reduce(
    (out, at, i) =>
      place(out, click(-10 - (i % 4) * 2, 30 + i, { ringHz: 2200 + (i % 5) * 300 }), at),
    room(4)
  ),
  "click-mouse-double-2s": place(
    place(room(2), click(-14, 51, { ringHz: 3600, ringMs: 6, tailMs: 50 }), 0.8),
    click(-14, 52, { ringHz: 3600, ringMs: 6, tailMs: 50 }),
    0.98
  ),
  "thump-desk-2s": place(room(2), thump(-6), 0.8),
  "tone-440hz-2s": mix(tone(2, 440, -14), room(2)),
  "tone-beep-1khz-300ms-2s": place(room(2), tone(0.3, 1000, -12), 0.8),
  "blip-noise-60ms-2s": place(room(2), toPeak(white(0.06, 0, 61), -10), 0.9),
  "blip-speech-fragment-60ms-2s": place(
    room(2),
    toPeak(speech("cs", "ano").slice(n(0.03), n(0.09)), -10),
    0.9
  ),
  // The same sounds as loud as a close microphone can take them.
  "tone-440hz-loud-2s": mix(tone(2, 440, -3), room(2)),
  "tone-1khz-loud-2s": mix(tone(2, 1000, -3), room(2)),
  "noise-fan-clipping-4s": toPeak(fan(4, -20, 17), -1),
  "noise-white-loud-3s": white(3, -12, 18),
  // The app's own start and stop chimes (dictationCues.js: 523+659 Hz, then
  // 587+440 Hz, 90 ms notes) heard back from the speakers, at two levels.
  "chime-start-stop-2s": place(
    place(room(2), chime([523.25, 659.25], -24), 0.05),
    chime([587.33, 440], -24),
    1.7
  ),
  "chime-start-stop-loud-2s": place(
    place(room(2), chime([523.25, 659.25], -3), 0.05),
    chime([587.33, 440], -3),
    1.7
  ),
  // The start cue alone, as it is captured: it plays once the recording runs.
  "chime-start-only-2s": place(room(2), chime([523.25, 659.25], -24), 0.3),
  "chime-start-speaker-and-room-2s": mix(
    place(room(2), toPeak(throughSpeakerAndRoom(chime([523.25, 659.25], 0), 101), -12), 0.3),
    fan(2, -48, 102)
  ),
  "chime-start-quiet-over-fan-2s": mix(
    place(room(2), chime([523.25, 659.25], -40), 0.3),
    fan(2, -46, 103)
  ),
  "chime-start-between-key-clicks-2s": place(
    place(place(room(2), click(-8, 104), 0.05), chime([523.25, 659.25], -20), 0.2),
    click(-8, 105),
    1.8
  ),
  // An accidental tap of the hotkey: the recording itself is too short.
  "tap-250ms-room": room(0.25, 71),
  "tap-250ms-speech-onset": spoken(speech("en-us", "hello").slice(0, n(0.15)), {
    lead: 0.05,
    trail: 0.05,
  }),
};

// ---- must pass -------------------------------------------------------------
const words = [
  ["cs", "ano"],
  ["cs", "ne"],
  ["cs", "jo"],
  ["cs", "dobře"],
  ["sk", "áno"],
  ["sk", "nie"],
  ["sk", "hej"],
  ["en-us", "yes"],
  ["en-us", "no"],
  ["en-us", "okay"],
];
const sentences = {
  cs: "Zítra ráno mám schůzku, pošlu ti to odpoledne.",
  sk: "Zajtra ráno mám stretnutie, pošlem ti to poobede.",
  "en-us": "I will send you the report this afternoon.",
};

const pass = {};
const slug = (text) =>
  text
    .normalize("NFD")
    .replace(/[^a-zA-Z]/g, "")
    .toLowerCase();
for (const [voice, word] of words) {
  pass[`word-${voice.slice(0, 2)}-${slug(word)}`] = spoken(speech(voice, word));
}
for (const [voice, text] of Object.entries(sentences)) {
  pass[`sentence-${voice.slice(0, 2)}`] = spoken(speech(voice, text));
}
// Quiet microphones: the capture runs without gain control, so the same word can
// arrive 20 to 35 dB lower, with the room noise lower too.
pass["word-cs-ano-quiet-28db"] = spoken(speech("cs", "ano"), { peakDb: -28, roomDb: -72 });
pass["word-cs-ano-quiet-40db"] = spoken(speech("cs", "ano"), { peakDb: -40, roomDb: -80 });
pass["word-sk-nie-quiet-40db"] = spoken(speech("sk", "nie"), { peakDb: -40, roomDb: -80 });
pass["sentence-cs-quiet-40db"] = spoken(speech("cs", sentences.cs), { peakDb: -40, roomDb: -80 });
// Speech over a fan, about 15 dB above it.
{
  const voice = spoken(speech("cs", "dobře"), { peakDb: -14, lead: 0.5, trail: 0.5 });
  pass["word-cs-dobre-over-fan"] = mix(voice, fan(voice.length / RATE, -40, 81));
}
{
  const voice = spoken(speech("sk", sentences.sk), { peakDb: -14, lead: 0.5, trail: 0.5 });
  pass["sentence-sk-over-fan"] = mix(voice, fan(voice.length / RATE, -40, 82));
}
// The key that starts and stops a hold-to-talk dictation is louder than the word.
{
  const voice = spoken(speech("cs", "jo"), { peakDb: -20, lead: 0.5, trail: 0.5 });
  place(voice, click(-6, 91), 0.05);
  place(voice, click(-6, 92), voice.length / RATE - 0.2);
  pass["word-cs-jo-between-key-clicks"] = voice;
}
// The same on a quiet microphone: the clicks set the peak, the word is 34 dB under them.
{
  const voice = spoken(speech("cs", "jo"), { peakDb: -40, roomDb: -76, lead: 0.5, trail: 0.5 });
  place(voice, click(-6, 93), 0.05);
  place(voice, click(-6, 94), voice.length / RATE - 0.2);
  pass["word-cs-jo-quiet-between-loud-clicks"] = voice;
}
// A word right after the start cue, and one spoken over it.
{
  const voice = spoken(speech("cs", "ano"), { lead: 0.6, trail: 0.5 });
  pass["word-cs-ano-after-start-cue"] = place(voice, chime([523.25, 659.25], -20), 0.2);
}
{
  const voice = spoken(speech("cs", "ano"), { lead: 0.35, trail: 0.5 });
  pass["word-cs-ano-over-start-cue"] = place(
    voice,
    toPeak(throughSpeakerAndRoom(chime([523.25, 659.25], 0), 106), -12),
    0.2
  );
}
// Clipped, fast speech: the shortest a real one-word answer gets.
pass["word-cs-jo-fast"] = spoken(speech("cs", "jo", { wpm: 320 }));
pass["word-sk-hej-fast"] = spoken(speech("sk", "hej", { wpm: 320 }));
pass["word-en-no-fast"] = spoken(speech("en-us", "no", { wpm: 320 }));
// Speech from the first sample to the last, with no pause to read a noise floor from.
pass["sentence-en-no-pauses"] = toPeak(speech("en-us", sentences["en-us"]), -8);
// Whispered and fast speech.
pass["sentence-cs-whisper"] = spoken(speech("cs+whisper", sentences.cs), { peakDb: -20 });
pass["word-cs-ne-fast"] = spoken(speech("cs", "ne", { wpm: 260 }));

// Cases the gate is known to decide wrongly. The harness lists them without
// failing, so a change that fixes one shows up in its table.
const KNOWN_WRONG = {
  ignore: [],
  pass: ["word-cs-jo-fast", "word-cs-jo-quiet-between-loud-clicks"],
};

for (const folder of ["ignore", "pass", "known-wrong"]) {
  fs.rmSync(path.join(HERE, folder), { recursive: true, force: true });
}
for (const [expected, tracks] of Object.entries({ ignore, pass })) {
  for (const [name, track] of Object.entries(tracks)) {
    const known = KNOWN_WRONG[expected].includes(name);
    write(known ? `known-wrong/${expected}` : expected, name, track);
  }
}
console.log(`ignore: ${Object.keys(ignore).length} files, pass: ${Object.keys(pass).length} files`);
