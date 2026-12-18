// Log-mel filterbank features for the spoken-language model (SpeechBrain
// VoxLingua107 ECAPA, exported to ONNX). The model was trained behind
// SpeechBrain's Fbank(n_mels=60) and a per-utterance mean subtraction, so this
// mirrors speechbrain/lobes/features.py Fbank and
// speechbrain/processing/features.py STFT + Filterbank exactly:
// - torch.stft, center=True with zero padding of n_fft/2 on each side,
//   periodic Hamming window of 400 samples, hop 160, n_fft 400;
// - power spectrum |X|²;
// - 60 triangular filters on linear frequency, centred on an HTK mel scale
//   (2595·log10(1 + f/700)) from 0 to 8 kHz, each with its left band width
//   on both sides (SpeechBrain's quirk);
// - 10·log10(max(x, 1e-10)), floored at the utterance's maximum minus 80 dB;
// - then each filter's mean over time subtracted.
// It is not the Kaldi fbank in speakerFbank.js: window, scale and filters differ.

const SAMPLE_RATE = 16000;
const N_FFT = 400;
const HOP = 160;
const NUM_MELS = 60;
const NUM_BINS = N_FFT / 2 + 1;
const AMIN = 1e-10;
const TOP_DB = 80;

let window = null;
let filters = null;
let twiddleRe = null;
let twiddleIm = null;

function setup() {
  if (window) return;
  window = new Float64Array(N_FFT);
  for (let n = 0; n < N_FFT; n++) window[n] = 0.54 - 0.46 * Math.cos((2 * Math.PI * n) / N_FFT);

  twiddleRe = new Float64Array(N_FFT);
  twiddleIm = new Float64Array(N_FFT);
  for (let t = 0; t < N_FFT; t++) {
    twiddleRe[t] = Math.cos((-2 * Math.PI * t) / N_FFT);
    twiddleIm[t] = Math.sin((-2 * Math.PI * t) / N_FFT);
  }

  const toMel = (hz) => 2595 * Math.log10(1 + hz / 700);
  const toHz = (mel) => 700 * (10 ** (mel / 2595) - 1);
  const melMax = toMel(SAMPLE_RATE / 2);
  const hz = [];
  for (let i = 0; i < NUM_MELS + 2; i++) hz.push(toHz((melMax * i) / (NUM_MELS + 1)));
  filters = [];
  for (let m = 0; m < NUM_MELS; m++) {
    const center = hz[m + 1];
    const band = hz[m + 1] - hz[m];
    const weights = new Float64Array(NUM_BINS);
    let first = -1;
    let last = -1;
    for (let k = 0; k < NUM_BINS; k++) {
      const slope = ((k * SAMPLE_RATE) / N_FFT - center) / band;
      const weight = Math.max(0, Math.min(slope + 1, 1 - slope));
      weights[k] = weight;
      if (weight > 0) {
        if (first < 0) first = k;
        last = k;
      }
    }
    filters.push({ weights, first, last });
  }
}

// Mixed-radix Cooley-Tukey DFT for N = 400 = 2⁴·5²: about 7,200 complex
// multiplications a frame instead of 80,000 for the direct sum.
function dft(inRe, inIm, offset, stride, n, outRe, outIm, outOffset) {
  if (n === 1) {
    outRe[outOffset] = inRe[offset];
    outIm[outOffset] = inIm[offset];
    return;
  }
  const p = n % 2 === 0 ? 2 : 5;
  const m = n / p;
  for (let r = 0; r < p; r++) {
    dft(inRe, inIm, offset + r * stride, stride * p, m, outRe, outIm, outOffset + r * m);
  }
  const step = N_FFT / n;
  const yRe = new Float64Array(p);
  const yIm = new Float64Array(p);
  for (let k = 0; k < m; k++) {
    for (let r = 0; r < p; r++) {
      yRe[r] = outRe[outOffset + r * m + k];
      yIm[r] = outIm[outOffset + r * m + k];
    }
    for (let q = 0; q < p; q++) {
      const index = k + q * m;
      let sumRe = 0;
      let sumIm = 0;
      for (let r = 0; r < p; r++) {
        const t = ((r * index) % n) * step;
        sumRe += yRe[r] * twiddleRe[t] - yIm[r] * twiddleIm[t];
        sumIm += yRe[r] * twiddleIm[t] + yIm[r] * twiddleRe[t];
      }
      outRe[outOffset + index] = sumRe;
      outIm[outOffset + index] = sumIm;
    }
  }
}

/**
 * @param {Float32Array} samples 16 kHz mono, in [-1, 1]
 * @returns {{ features: Float32Array, numFrames: number } | null} [numFrames × 60], row-major
 */
function computeLanguageIdFeatures(samples) {
  if (!samples?.length) return null;
  setup();
  const pad = N_FFT / 2;
  const numFrames = 1 + Math.floor(samples.length / HOP);
  const db = new Float64Array(numFrames * NUM_MELS);
  const frameRe = new Float64Array(N_FFT);
  const frameIm = new Float64Array(N_FFT);
  const specRe = new Float64Array(N_FFT);
  const specIm = new Float64Array(N_FFT);
  const power = new Float64Array(NUM_BINS);
  let maxDb = -Infinity;

  for (let f = 0; f < numFrames; f++) {
    const start = f * HOP - pad;
    for (let i = 0; i < N_FFT; i++) {
      const s = start + i;
      frameRe[i] = s >= 0 && s < samples.length ? samples[s] * window[i] : 0;
    }
    dft(frameRe, frameIm, 0, 1, N_FFT, specRe, specIm, 0);
    for (let k = 0; k < NUM_BINS; k++) power[k] = specRe[k] * specRe[k] + specIm[k] * specIm[k];
    for (let m = 0; m < NUM_MELS; m++) {
      const { weights, first, last } = filters[m];
      let energy = 0;
      for (let k = first; k <= last; k++) energy += power[k] * weights[k];
      const value = 10 * Math.log10(Math.max(energy, AMIN));
      db[f * NUM_MELS + m] = value;
      if (value > maxDb) maxDb = value;
    }
  }

  const floor = maxDb - TOP_DB;
  const mean = new Float64Array(NUM_MELS);
  for (let i = 0; i < db.length; i++) {
    if (db[i] < floor) db[i] = floor;
    mean[i % NUM_MELS] += db[i];
  }
  const features = new Float32Array(db.length);
  for (let i = 0; i < db.length; i++) features[i] = db[i] - mean[i % NUM_MELS] / numFrames;
  return { features, numFrames };
}

module.exports = {
  computeLanguageIdFeatures,
  LANGUAGE_ID_SAMPLE_RATE: SAMPLE_RATE,
  LANGUAGE_ID_NUM_MELS: NUM_MELS,
};
