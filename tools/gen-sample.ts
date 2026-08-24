/**
 * Generates the bundled MP3 samples.
 *
 * Every famous *recording* of a jazz standard is copyrighted, so we cannot ship
 * one. Instead this renders a piano-trio arrangement of public-domain material
 * with a small software synth and encodes it with lamejs:
 *
 *   1. "When the Saints Go Marching In" — traditional, public domain, and one
 *      of the most recorded standards in jazz (Louis Armstrong's signature).
 *   2. "Blues in F" — an original 12-bar jazz blues written for this repo, so
 *      there is a second, harmonically different file to test against.
 *
 * Run with:  npm run sample
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Mp3Encoder } from '@breezystack/lamejs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, '../assets/samples');
const SR = 44100;

// ---------------------------------------------------------------- utilities

const midiToHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

interface Track {
  left: Float32Array;
  right: Float32Array;
}

function makeTrack(seconds: number): Track {
  const n = Math.ceil(seconds * SR);
  return { left: new Float32Array(n), right: new Float32Array(n) };
}

function addSample(track: Track, i: number, value: number, pan: number): void {
  if (i < 0 || i >= track.left.length) return;
  const l = Math.cos(((pan + 1) / 2) * (Math.PI / 2));
  const r = Math.sin(((pan + 1) / 2) * (Math.PI / 2));
  track.left[i] += value * l;
  track.right[i] += value * r;
}

/**
 * Additive piano-ish voice: a handful of slightly inharmonic partials, each
 * with its own decay (high partials die first, as on a real string).
 */
function piano(
  track: Track,
  startSec: number,
  durSec: number,
  midi: number,
  gain: number,
  pan = 0,
  brightness = 0.5,
): void {
  const f0 = midiToHz(midi);
  const start = Math.floor(startSec * SR);
  const total = Math.floor((durSec + 0.9) * SR);
  const partials = 7;
  const attack = Math.max(1, Math.floor(0.004 * SR));

  const amps: number[] = [];
  const decays: number[] = [];
  for (let h = 1; h <= partials; h++) {
    amps.push((1 / Math.pow(h, 1.6 - brightness * 0.55)) * (h === 1 ? 1 : 0.85));
    decays.push(2.2 / (1 + h * 0.55) + durSec * 0.5);
  }

  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const env = i < attack ? i / attack : 1;
    let sum = 0;
    for (let h = 1; h <= partials; h++) {
      const freq = f0 * h * (1 + (h - 1) * 0.0004);
      if (freq > SR / 2.2) break;
      const decay = Math.exp(-t / decays[h - 1]);
      sum += amps[h - 1] * decay * Math.sin(2 * Math.PI * freq * t + h * 0.7);
    }
    addSample(track, start + i, sum * gain * env * 0.16, pan);
  }
}

/** Upright bass: mostly fundamental, short pluck transient, quick decay. */
function bass(
  track: Track,
  startSec: number,
  durSec: number,
  midi: number,
  gain: number,
): void {
  const f0 = midiToHz(midi);
  const start = Math.floor(startSec * SR);
  const total = Math.floor(Math.min(durSec + 0.35, 1.6) * SR);
  const attack = Math.max(1, Math.floor(0.008 * SR));
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const env = (i < attack ? i / attack : 1) * Math.exp(-t / (durSec * 0.6 + 0.28));
    const body =
      Math.sin(2 * Math.PI * f0 * t) +
      0.32 * Math.sin(4 * Math.PI * f0 * t) +
      0.1 * Math.sin(6 * Math.PI * f0 * t);
    // Finger noise on the attack.
    const pluck = i < 0.02 * SR ? (Math.random() * 2 - 1) * 0.25 * (1 - i / (0.02 * SR)) : 0;
    addSample(track, start + i, (body + pluck) * env * gain * 0.3, -0.15);
  }
}

/** Band-passed noise burst — ride, hi-hat and snare all come from this. */
function cymbal(
  track: Track,
  startSec: number,
  durSec: number,
  gain: number,
  centerHz: number,
  pan = 0.35,
  q = 0.6,
): void {
  const start = Math.floor(startSec * SR);
  const total = Math.floor(durSec * SR);
  // Two-pole resonant bandpass, applied sample by sample.
  const w = (2 * Math.PI * centerHz) / SR;
  const alpha = Math.sin(w) / (2 * q);
  const norm = 1 + alpha;
  const b0 = alpha / norm;
  const a1 = (-2 * Math.cos(w)) / norm;
  const a2 = (1 - alpha) / norm;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < total; i++) {
    const t = i / SR;
    const x = Math.random() * 2 - 1;
    const y = b0 * (x - x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    const env = Math.exp(-t / (durSec * 0.32));
    addSample(track, start + i, y * env * gain, pan);
  }
}

/** Schroeder-style reverb: four combs in parallel, two allpasses in series. */
function reverb(track: Track, mix: number): void {
  const combs = [1687, 1801, 2053, 2251];
  const feedback = [0.78, 0.76, 0.74, 0.72];
  const allpass = [556, 441];

  for (const channel of [track.left, track.right] as const) {
    const wet = new Float32Array(channel.length);
    for (let c = 0; c < combs.length; c++) {
      const d = combs[c] + (channel === track.right ? 23 : 0);
      const buf = new Float32Array(d);
      let idx = 0;
      for (let i = 0; i < channel.length; i++) {
        const out = buf[idx];
        buf[idx] = channel[i] + out * feedback[c];
        idx = (idx + 1) % d;
        wet[i] += out * 0.25;
      }
    }
    for (const d of allpass) {
      const buf = new Float32Array(d);
      let idx = 0;
      for (let i = 0; i < wet.length; i++) {
        const bufOut = buf[idx];
        const out = -wet[i] + bufOut;
        buf[idx] = wet[i] + bufOut * 0.5;
        idx = (idx + 1) % d;
        wet[i] = out;
      }
    }
    for (let i = 0; i < channel.length; i++) {
      channel[i] = channel[i] * (1 - mix * 0.35) + wet[i] * mix * 0.5;
    }
  }
}

function normalize(track: Track, peak = 0.89): void {
  let max = 0;
  for (let i = 0; i < track.left.length; i++) {
    max = Math.max(max, Math.abs(track.left[i]), Math.abs(track.right[i]));
  }
  if (max < 1e-6) return;
  const g = peak / max;
  for (let i = 0; i < track.left.length; i++) {
    // Soft clip so the loudest hits round over instead of squaring off.
    track.left[i] = Math.tanh(track.left[i] * g * 1.05) * 0.96;
    track.right[i] = Math.tanh(track.right[i] * g * 1.05) * 0.96;
  }
}

function toMp3(track: Track, kbps = 192): Uint8Array {
  const toInt16 = (input: Float32Array) => {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  };
  const l = toInt16(track.left);
  const r = toInt16(track.right);
  const enc = new Mp3Encoder(2, SR, kbps);
  const chunks: Uint8Array[] = [];
  const block = 1152;
  for (let i = 0; i < l.length; i += block) {
    const c = enc.encodeBuffer(l.subarray(i, i + block), r.subarray(i, i + block));
    if (c.length) chunks.push(new Uint8Array(c));
  }
  const tail = enc.flush();
  if (tail.length) chunks.push(new Uint8Array(tail));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

// ------------------------------------------------------------- arrangement

interface Chord {
  root: number;
  /** Semitone offsets from the root. */
  type: number[];
  name: string;
}

const maj = (root: number, name: string): Chord => ({ root, type: [0, 4, 7, 11], name });
const dom = (root: number, name: string): Chord => ({ root, type: [0, 4, 7, 10], name });
const min7 = (root: number, name: string): Chord => ({ root, type: [0, 3, 7, 10], name });

/** [beat within the tune, midi, duration in beats] */
type MelodyNote = [number, number, number];

interface Arrangement {
  title: string;
  bpm: number;
  bars: number;
  choruses: number;
  /** One chord per bar. */
  changes: Chord[];
  melody: MelodyNote[];
  swing: number;
}

/** Swing placement: the "and" of each beat sits on the triplet. */
function swingBeat(beat: number, amount: number): number {
  const frac = beat - Math.floor(beat);
  if (Math.abs(frac - 0.5) < 0.08) return Math.floor(beat) + 0.5 + (2 / 3 - 0.5) * amount;
  return beat;
}

/** Rootless left-hand voicing: 3rd and 7th plus a colour tone. */
function comp(chord: Chord): number[] {
  const base = chord.root + 12;
  const third = base + chord.type[1];
  const seventh = base + chord.type[3];
  const ninth = base + 14;
  const fifth = base + chord.type[2];
  return [third, seventh, fifth > third + 6 ? fifth : ninth];
}

/** Walking line: root, an approach and a chord tone, one per beat. */
function walk(chord: Chord, next: Chord, beat: number): number {
  const root = chord.root - 12;
  const tones = [root, root + chord.type[2], root + chord.type[1], root + chord.type[3]];
  const step = beat % 4;
  if (step === 0) return root;
  if (step === 3) {
    // Chromatic approach into the next bar's root.
    const target = next.root - 12;
    return target + (target > root ? -1 : 1);
  }
  return tones[step % tones.length];
}

function render(arr: Arrangement): Track {
  const beatsPerBar = 4;
  const totalBeats = arr.bars * beatsPerBar * arr.choruses;
  const spb = 60 / arr.bpm;
  const seconds = totalBeats * spb + 3.2;
  const track = makeTrack(seconds);

  const chordAt = (bar: number) => arr.changes[bar % arr.changes.length];

  for (let chorus = 0; chorus < arr.choruses; chorus++) {
    const chorusBeatOffset = chorus * arr.bars * beatsPerBar;

    // --- melody (head on every chorus, an octave up and softer on the last) ---
    for (const [beat, midi, dur] of arr.melody) {
      const t = (chorusBeatOffset + swingBeat(beat, arr.swing)) * spb;
      const octave = chorus === arr.choruses - 1 ? 12 : 0;
      const gain = chorus === arr.choruses - 1 ? 0.78 : 1;
      // Slight accents on downbeats and a little human timing.
      const accent = Math.abs((beat % 4) - 0) < 0.1 ? 1.12 : 1;
      const jitter = (Math.random() - 0.5) * 0.012;
      piano(track, t + jitter, dur * spb, midi + octave, gain * accent, 0.22, 0.62);
    }

    for (let bar = 0; bar < arr.bars; bar++) {
      const chord = chordAt(bar);
      const next = chordAt(bar + 1);
      const barBeat = chorusBeatOffset + bar * beatsPerBar;

      // --- comping: charleston-ish stabs on 1 and the "and" of 2 ---
      for (const hit of [0, 1.5, 3.5]) {
        if (hit === 3.5 && Math.random() < 0.45) continue;
        const t = (barBeat + swingBeat(hit, arr.swing)) * spb;
        for (const note of comp(chord)) {
          piano(track, t, 0.9 * spb, note, 0.5, -0.28, 0.34);
        }
      }

      // --- walking bass, one note per beat ---
      for (let b = 0; b < beatsPerBar; b++) {
        const t = (barBeat + b) * spb;
        bass(track, t, 0.92 * spb, walk(chord, next, b), 1);
      }

      // --- ride pattern: quarters plus the swung "and" of 2 and 4 ---
      for (let b = 0; b < beatsPerBar; b++) {
        const t = (barBeat + b) * spb;
        cymbal(track, t, 0.42, b % 2 === 0 ? 0.055 : 0.042, 6200, 0.4, 0.5);
        if (b === 1 || b === 3) {
          const t2 = (barBeat + swingBeat(b + 0.5, arr.swing)) * spb;
          cymbal(track, t2, 0.3, 0.036, 6600, 0.45, 0.5);
        }
      }
      // Hi-hat foot on 2 and 4.
      for (const b of [1, 3]) {
        cymbal(track, (barBeat + b) * spb, 0.12, 0.07, 9000, -0.3, 1.2);
      }
    }
  }

  reverb(track, 0.34);
  normalize(track);
  return track;
}

// --------------------------------------------------------------- the tunes

/** "When the Saints Go Marching In" — traditional, public domain. Key of C. */
const SAINTS: Arrangement = {
  title: 'When the Saints Go Marching In',
  bpm: 138,
  bars: 16,
  choruses: 2,
  swing: 0.85,
  changes: [
    maj(60, 'C'), maj(60, 'C'), maj(60, 'C'), maj(60, 'C'),
    maj(60, 'C'), maj(60, 'C'), dom(55, 'G7'), dom(55, 'G7'),
    maj(60, 'C'), maj(60, 'C'), dom(60, 'C7'), maj(53, 'F'),
    maj(53, 'F'), maj(60, 'C'), dom(55, 'G7'), maj(60, 'C'),
  ],
  melody: [
    // bar 1 pickup: C E F  ->  G held
    [1, 60, 1], [2, 64, 1], [3, 65, 1],
    [4, 67, 3.5],
    [9, 60, 1], [10, 64, 1], [11, 65, 1],
    [12, 67, 3.5],
    [17, 60, 1], [18, 64, 1], [19, 65, 1],
    [20, 67, 1], [21, 64, 1], [23, 60, 1],
    [24, 64, 2], [26, 62, 2],
    [28, 62, 3.5],
    // second half
    [33, 64, 1], [34, 64, 1], [35, 62, 1],
    [36, 60, 2], [38, 64, 2],
    [40, 67, 3], [43, 67, 1],
    [44, 65, 3.5],
    [48, 64, 1], [49, 65, 1], [50, 67, 1], [51, 64, 1],
    [52, 60, 2], [54, 62, 2],
    [56, 60, 4],
  ],
};

/** An original 12-bar jazz blues in F, written for this repo. */
const BLUES_IN_F: Arrangement = {
  title: 'Blues in F',
  bpm: 124,
  bars: 12,
  choruses: 3,
  swing: 0.9,
  changes: [
    dom(65, 'F7'), dom(70, 'Bb7'), dom(65, 'F7'), min7(72, 'Cm7'),
    dom(70, 'Bb7'), dom(70, 'Bb7'), dom(65, 'F7'), dom(62, 'D7'),
    min7(67, 'Gm7'), dom(72, 'C7'), dom(65, 'F7'), dom(72, 'C7'),
  ],
  melody: [
    [0, 65, 0.5], [0.5, 68, 0.5], [1, 69, 1], [2, 72, 1.5],
    [4, 70, 0.5], [4.5, 68, 0.5], [5, 65, 2],
    [8, 65, 0.5], [8.5, 68, 0.5], [9, 69, 1], [10, 68, 1.5],
    [12, 72, 1], [13, 70, 0.5], [13.5, 69, 0.5], [14, 68, 2],
    [16, 70, 0.5], [16.5, 73, 0.5], [17, 74, 1], [18, 77, 1.5],
    [20, 75, 0.5], [20.5, 73, 0.5], [21, 70, 2],
    [24, 65, 0.5], [24.5, 68, 0.5], [25, 69, 1], [26, 72, 1.5],
    [28, 74, 0.5], [28.5, 72, 0.5], [29, 69, 1], [30, 66, 1],
    [32, 67, 0.5], [32.5, 70, 0.5], [33, 72, 1], [34, 70, 1.5],
    [36, 72, 0.5], [36.5, 74, 0.5], [37, 76, 1], [38, 77, 1],
    [40, 77, 0.5], [40.5, 75, 0.5], [41, 72, 1], [42, 69, 1.5],
    [44, 72, 1], [45, 70, 1], [46, 65, 2],
  ],
};

// ------------------------------------------------------------------- main

function build(arr: Arrangement, filename: string): void {
  process.stdout.write(`rendering ${arr.title} ... `);
  const started = Date.now();
  const track = render(arr);
  const mp3 = toMp3(track);
  const path = resolve(OUT_DIR, filename);
  writeFileSync(path, mp3);
  const seconds = track.left.length / SR;
  process.stdout.write(
    `${(mp3.length / 1024 / 1024).toFixed(2)} MB, ${seconds.toFixed(1)}s ` +
      `(${((Date.now() - started) / 1000).toFixed(1)}s)\n`,
  );
}

mkdirSync(OUT_DIR, { recursive: true });
build(SAINTS, 'saints-go-marching-in.mp3');
build(BLUES_IN_F, 'blues-in-f.mp3');
console.log(`\nwrote samples to ${OUT_DIR}`);
