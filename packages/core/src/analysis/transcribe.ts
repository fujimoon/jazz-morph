/**
 * Audio -> Score transcription.
 *
 * The pipeline is deliberately classical rather than learned, so it runs
 * offline in the browser with no model download:
 *
 *   1. downmix + downsample
 *   2. STFT magnitudes, spectrally whitened
 *   3. spectral-flux onset envelope -> peak picking
 *   4. tempo from the autocorrelation of that envelope
 *   5. per-segment multi-pitch estimation by iterative harmonic-sum salience
 *   6. quantisation to a beat grid, key estimate, staff assignment
 *
 * It is a transcription of the *salient* notes, not a full orchestral score —
 * which is exactly what the downstream genome/re-performance stages need.
 */

import { hann, magnitudeSpectrum } from './fft';
import { chromaFromPitches, estimateKey } from './key';
import {
  type Note,
  type Score,
  assignVoices,
  frequencyToMidi,
  midiToFrequency,
  noteId,
  sortNotes,
} from '../score/model';

export interface TranscribeOptions {
  /** Lowest / highest MIDI note considered. */
  minPitch?: number;
  maxPitch?: number;
  /** Maximum simultaneous notes reported per segment. */
  maxPolyphony?: number;
  /** Grid for quantisation, in beats. 0.25 = sixteenth notes. */
  grid?: number;
  /** Salience threshold as a fraction of the frame's strongest candidate. */
  saliencyThreshold?: number;
  title?: string;
  onProgress?: (stage: string, ratio: number) => void;
}

const ANALYSIS_RATE = 22050;
const FRAME = 4096;
const HOP = 512;

function downsampleMono(input: Float32Array, from: number, to: number): Float32Array {
  if (from <= to) return input;
  const ratio = to / from;
  const outLen = Math.max(1, Math.floor(input.length * ratio));
  const out = new Float32Array(outLen);
  const window = Math.max(1, Math.floor(from / to));
  for (let i = 0; i < outLen; i++) {
    const src = Math.floor(i / ratio);
    let sum = 0;
    let count = 0;
    for (let k = 0; k < window && src + k < input.length; k++) {
      sum += input[src + k];
      count++;
    }
    out[i] = count > 0 ? sum / count : 0;
  }
  return out;
}

/**
 * Divide each bin by a smoothed local average so that loud low partials stop
 * dominating the salience sum. Keeps pitch detection timbre-agnostic.
 */
function whiten(mag: Float32Array): Float32Array {
  const n = mag.length;
  const out = new Float32Array(n);
  const radius = 12;
  for (let i = 0; i < n; i++) {
    let sum = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < n) {
        sum += mag[j];
        count++;
      }
    }
    const local = count > 0 ? sum / count : 0;
    out[i] = mag[i] / (local + 1e-6);
  }
  return out;
}

/** Magnitude at an arbitrary frequency, linearly interpolated between bins. */
function magAt(spec: Float32Array, freq: number, binHz: number): number {
  const pos = freq / binHz;
  const i0 = Math.floor(pos);
  if (i0 < 0 || i0 + 1 >= spec.length) return 0;
  const frac = pos - i0;
  return spec[i0] * (1 - frac) + spec[i0 + 1] * frac;
}

interface Stft {
  frames: Float32Array[];
  binHz: number;
  frameRate: number;
}

function computeStft(mono: Float32Array, rate: number, onProgress?: (r: number) => void): Stft {
  const window = hann(FRAME);
  const frames: Float32Array[] = [];
  const count = Math.max(1, Math.floor((mono.length - FRAME) / HOP) + 1);
  const frame = new Float32Array(FRAME);
  for (let f = 0; f < count; f++) {
    const offset = f * HOP;
    for (let i = 0; i < FRAME; i++) {
      const s = offset + i;
      frame[i] = s < mono.length ? mono[s] : 0;
    }
    frames.push(magnitudeSpectrum(frame, window));
    if (onProgress && f % 64 === 0) onProgress(f / count);
  }
  return { frames, binHz: rate / FRAME, frameRate: rate / HOP };
}

/** Half-wave-rectified spectral flux, normalised to 0..1. */
function onsetEnvelope(frames: Float32Array[]): Float32Array {
  const env = new Float32Array(frames.length);
  for (let f = 1; f < frames.length; f++) {
    const cur = frames[f];
    const prev = frames[f - 1];
    let flux = 0;
    for (let k = 0; k < cur.length; k++) {
      const d = Math.log1p(cur[k]) - Math.log1p(prev[k]);
      if (d > 0) flux += d;
    }
    env[f] = flux;
  }
  let max = 0;
  for (const v of env) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < env.length; i++) env[i] /= max;
  return env;
}

/** Autocorrelation of the onset envelope, restricted to 55..210 BPM. */
function estimateTempo(env: Float32Array, frameRate: number): number {
  const minBpm = 55;
  const maxBpm = 210;
  const minLag = Math.max(2, Math.floor((60 / maxBpm) * frameRate));
  const maxLag = Math.min(env.length - 1, Math.ceil((60 / minBpm) * frameRate));
  if (maxLag <= minLag) return 120;

  let mean = 0;
  for (const v of env) mean += v;
  mean /= env.length;

  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = lag; i < env.length; i++) sum += (env[i] - mean) * (env[i - lag] - mean);
    // Slight bias to the middle of the tempo range keeps us off half/double time.
    const bpm = (60 * frameRate) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 110), 2) / 0.36);
    const score = (sum / (env.length - lag)) * prior;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  const bpm = (60 * frameRate) / bestLag;
  return Math.max(minBpm, Math.min(maxBpm, Math.round(bpm * 10) / 10));
}

/** Adaptive-threshold peak picking over the onset envelope. */
function pickOnsets(env: Float32Array, frameRate: number): number[] {
  const onsets: number[] = [];
  const radius = 6;
  const minGapFrames = Math.max(2, Math.floor(0.06 * frameRate));
  let lastPeak = -Infinity;

  for (let i = 1; i < env.length - 1; i++) {
    let localMean = 0;
    let count = 0;
    for (let k = -radius * 3; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < env.length) {
        localMean += env[j];
        count++;
      }
    }
    localMean = count > 0 ? localMean / count : 0;
    const threshold = localMean * 1.35 + 0.02;

    if (env[i] < threshold) continue;
    let isPeak = true;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j >= 0 && j < env.length && env[j] > env[i]) {
        isPeak = false;
        break;
      }
    }
    if (isPeak && i - lastPeak >= minGapFrames) {
      onsets.push(i);
      lastPeak = i;
    }
  }
  if (onsets.length === 0) onsets.push(0);
  return onsets;
}

/**
 * Multi-pitch estimation for one averaged spectrum.
 *
 * Iterative: score every candidate pitch by a weighted harmonic sum, take the
 * winner, subtract the energy it explains, repeat. That subtraction is what
 * suppresses the octave and fifth ghosts a single-pass harmonic sum produces.
 */
function estimatePitches(
  spectrum: Float32Array,
  binHz: number,
  minPitch: number,
  maxPitch: number,
  maxPolyphony: number,
  threshold: number,
): { pitch: number; salience: number }[] {
  const nyquist = binHz * (spectrum.length - 1);
  const residual = Float32Array.from(spectrum);
  const harmonics = 8;
  const found: { pitch: number; salience: number }[] = [];
  let firstSalience = 0;

  for (let iter = 0; iter < maxPolyphony; iter++) {
    let bestPitch = -1;
    let bestScore = 0;
    // Quarter-semitone resolution, refined to the nearest semitone afterwards.
    for (let p = minPitch; p <= maxPitch; p += 0.25) {
      const f0 = midiToFrequency(p);
      if (f0 * 2 > nyquist) break;
      let score = 0;
      for (let h = 1; h <= harmonics; h++) {
        const f = f0 * h;
        if (f > nyquist) break;
        score += magAt(residual, f, binHz) / Math.sqrt(h);
      }
      // Penalise candidates that are really the octave above a real note.
      const subOctave = magAt(residual, f0 / 2, binHz);
      score -= subOctave * 0.6;
      if (score > bestScore) {
        bestScore = score;
        bestPitch = p;
      }
    }
    if (bestPitch < 0) break;
    if (iter === 0) firstSalience = bestScore;
    else if (bestScore < firstSalience * threshold) break;

    const rounded = Math.round(bestPitch);
    if (!found.some((n) => n.pitch === rounded)) {
      found.push({ pitch: rounded, salience: bestScore });
    }

    // Remove this pitch's harmonic energy from the residual.
    const f0 = midiToFrequency(bestPitch);
    for (let h = 1; h <= harmonics; h++) {
      const f = f0 * h;
      if (f > nyquist) break;
      const center = f / binHz;
      const width = Math.max(1.5, center * 0.03);
      const lo = Math.max(0, Math.floor(center - width));
      const hi = Math.min(residual.length - 1, Math.ceil(center + width));
      for (let k = lo; k <= hi; k++) residual[k] *= 0.15;
    }
  }

  // Final octave-ghost pass. Subtraction removes most of them, but a note whose
  // partials are strong will still leave enough at 2f0 to score a weak hit.
  return found.filter((cand, i) =>
    !found.some(
      (other, j) =>
        j < i &&
        Math.abs(Math.abs(cand.pitch - other.pitch) - 12) < 0.5 &&
        cand.salience < other.salience * 0.8,
    ),
  );
}

export interface TranscriptionResult {
  score: Score;
  /** Detected onsets in seconds, useful for overlaying on the waveform. */
  onsetTimes: number[];
  detectedBpm: number;
  /** 12-slot pitch class histogram the key estimate came from. */
  chroma: number[];
}

export function transcribe(
  mono: Float32Array,
  sampleRate: number,
  opts: TranscribeOptions = {},
): TranscriptionResult {
  const minPitch = opts.minPitch ?? 36;
  const maxPitch = opts.maxPitch ?? 93;
  const maxPolyphony = opts.maxPolyphony ?? 4;
  const grid = opts.grid ?? 0.25;
  const threshold = opts.saliencyThreshold ?? 0.58;
  const progress = opts.onProgress;

  progress?.('downsample', 0.02);
  const signal = downsampleMono(mono, sampleRate, ANALYSIS_RATE);
  const rate = Math.min(sampleRate, ANALYSIS_RATE);

  progress?.('stft', 0.08);
  const stft = computeStft(signal, rate, (r) => progress?.('stft', 0.08 + r * 0.42));

  progress?.('onsets', 0.52);
  const env = onsetEnvelope(stft.frames);
  const bpm = estimateTempo(env, stft.frameRate);
  const onsetFrames = pickOnsets(env, stft.frameRate);
  const onsetTimes = onsetFrames.map((f) => (f * HOP) / rate);
  const firstOnsetSec = onsetTimes[0] ?? 0;

  progress?.('pitches', 0.58);
  const whitened = stft.frames.map(whiten);
  const notes: Note[] = [];
  const chromaPitches: number[] = [];
  const chromaWeights: number[] = [];

  for (let i = 0; i < onsetFrames.length; i++) {
    const startFrame = onsetFrames[i];
    const endFrame = i + 1 < onsetFrames.length ? onsetFrames[i + 1] : stft.frames.length;
    // Average a short window just after the onset: past the transient, before
    // the next note, so the spectrum is dominated by this note's steady state.
    const avgEnd = Math.min(endFrame, startFrame + 8);
    const bins = whitened[0].length;
    const avg = new Float32Array(bins);
    let frameCount = 0;
    for (let f = startFrame; f < avgEnd; f++) {
      const spec = whitened[f];
      for (let k = 0; k < bins; k++) avg[k] += spec[k];
      frameCount++;
    }
    if (frameCount === 0) continue;
    for (let k = 0; k < bins; k++) avg[k] /= frameCount;

    const detected = estimatePitches(
      avg,
      stft.binHz,
      minPitch,
      maxPitch,
      maxPolyphony,
      threshold,
    );
    if (detected.length === 0) continue;

    const startSec = (startFrame * HOP) / rate;
    const endSec = (endFrame * HOP) / rate;
    // Anchor the first detected onset on beat 0: peak picking needs a frame of
    // context, so it can never fire at t=0 and the whole score would otherwise
    // sit a fraction of a bar late.
    const startBeat = ((startSec - firstOnsetSec) * bpm) / 60;
    const durBeat = Math.max(grid, ((endSec - startSec) * bpm) / 60);
    const maxSal = detected[0].salience || 1;

    for (const d of detected) {
      notes.push({
        id: noteId(),
        pitch: d.pitch,
        start: Math.round(startBeat / grid) * grid,
        duration: Math.min(4, Math.max(grid, Math.round(durBeat / grid) * grid)),
        velocity: Math.max(0.25, Math.min(1, d.salience / maxSal)),
        voice: 0,
      });
      chromaPitches.push(d.pitch);
      chromaWeights.push(d.salience);
    }
    if (i % 16 === 0) progress?.('pitches', 0.58 + (i / onsetFrames.length) * 0.38);
  }

  progress?.('key', 0.97);
  const chroma = chromaFromPitches(chromaPitches, chromaWeights);
  const key = estimateKey(chroma);

  const score: Score = assignVoices({
    title: opts.title ?? 'Transcription',
    composer: 'transcribed by Jazz Morph',
    bpm,
    timeSignature: [4, 4],
    keyFifths: key.fifths,
    notes: sortNotes(notes),
  });

  progress?.('done', 1);
  return { score, onsetTimes, detectedBpm: bpm, chroma };
}

/** Convenience wrapper that reads the frequency back as a MIDI float. */
export const hzToMidi = frequencyToMidi;
