/**
 * The performance genome: numbers that change *how the score is played*.
 *
 * Nothing here adds or removes a notated pitch — every gene only moves onsets,
 * lengths, loudness and timbre. Play the same score with two performance
 * genomes and you get two readings of the same music.
 */

import type { Score } from '../score/model';
import { midiToFrequency } from '../score/model';
import { mulberry32 } from './rng';
import type { GeneSpec } from './scoreGenome';

export const PERFORMANCE_GENES: GeneSpec[] = [
  { key: 'tempoScale', label: 'Tempo scale', min: 0.5, max: 1.8, step: 0.01, hint: '譜面のテンポに対する倍率' },
  { key: 'swing', label: 'Swing', min: 0, max: 1, step: 0.01, hint: '裏拍を後ろへ。1.0 で三連系のジャズスウィング' },
  { key: 'laidBack', label: 'Laid back', min: -0.5, max: 0.5, step: 0.01, hint: '旋律を拍の後ろ/前へ置く（ノリ）' },
  { key: 'rubato', label: 'Rubato', min: 0, max: 1, step: 0.01, hint: 'フレーズ単位のテンポの揺れ' },
  { key: 'timingJitter', label: 'Timing humanise', min: 0, max: 1, step: 0.01, hint: '発音タイミングのばらつき' },
  { key: 'articulation', label: 'Articulation', min: 0, max: 1, step: 0.01, hint: '0 = スタッカート, 1 = レガート' },
  { key: 'accent', label: 'Downbeat accent', min: 0, max: 1, step: 0.01, hint: '強拍のアクセント量' },
  { key: 'backbeat', label: 'Backbeat', min: 0, max: 1, step: 0.01, hint: '2・4 拍を強調する' },
  { key: 'dynamicRange', label: 'Dynamic range', min: 0, max: 1.5, step: 0.01, hint: '強弱の幅' },
  { key: 'velocityJitter', label: 'Velocity humanise', min: 0, max: 1, step: 0.01, hint: '打鍵の強さのばらつき' },
  { key: 'brightness', label: 'Brightness', min: 0, max: 1, step: 0.01, hint: '倍音の量（音色の明るさ）' },
  { key: 'attack', label: 'Attack', min: 0.001, max: 0.15, step: 0.001, hint: '立ち上がりの速さ（秒）' },
  { key: 'release', label: 'Release', min: 0.05, max: 2.5, step: 0.01, hint: '減衰の長さ（秒）' },
  { key: 'bassOctave', label: 'Bass octave double', min: 0, max: 1, step: 0.01, hint: '低音を 1 オクターブ下で重ねる' },
  { key: 'reverb', label: 'Room', min: 0, max: 1, step: 0.01, hint: '残響量' },
  { key: 'seed', label: 'Seed', min: 1, max: 99999, step: 1, integer: true, hint: '人間らしさの乱数種' },
];

export type PerformanceGenome = Record<string, number>;

export function defaultPerformanceGenome(): PerformanceGenome {
  return {
    tempoScale: 1,
    swing: 0.55,
    laidBack: 0.06,
    rubato: 0.15,
    timingJitter: 0.18,
    articulation: 0.55,
    accent: 0.35,
    backbeat: 0.2,
    dynamicRange: 0.6,
    velocityJitter: 0.2,
    brightness: 0.45,
    attack: 0.006,
    release: 0.5,
    bassOctave: 0.25,
    reverb: 0.3,
    seed: 7,
  };
}

export interface PlayEvent {
  /** Seconds from the start of playback. */
  time: number;
  /** Seconds the key is held. */
  duration: number;
  pitch: number;
  frequency: number;
  gain: number;
  /** 0..1, drives the synth's harmonic content. */
  brightness: number;
  voice: 0 | 1;
  /** The notated onset in beats, for the score cursor. */
  beat: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Swing: push the second half of each beat later. `amount` 1 lands on the
 * 2:1 triplet ratio that a jazz rhythm section plays.
 */
function swingOffset(beat: number, amount: number): number {
  if (amount <= 0) return 0;
  const frac = beat - Math.floor(beat);
  // Only the "and" of the beat gets pushed.
  if (Math.abs(frac - 0.5) > 0.13) return 0;
  const target = 2 / 3; // triplet placement
  return (target - 0.5) * amount;
}

/** Slow sinusoidal tempo drift across phrases, plus phrase-final broadening. */
function rubatoScale(beat: number, beatsPerBar: number, amount: number): number {
  if (amount <= 0) return 1;
  const phrase = beatsPerBar * 4;
  const pos = (beat % phrase) / phrase;
  const drift = Math.sin(pos * Math.PI * 2) * 0.06;
  const broaden = pos > 0.87 ? (pos - 0.87) * 0.9 : 0;
  return 1 + (drift + broaden) * amount * 2;
}

/**
 * Turn a score into scheduled events under a performance genome.
 * Pure and cheap enough to re-run on every slider drag.
 */
export function performScore(score: Score, perf: PerformanceGenome): PlayEvent[] {
  const rng = mulberry32(Math.round(perf.seed) || 1);
  const beatsPerBar = score.timeSignature[0];
  const bpm = clamp(score.bpm * clamp(perf.tempoScale, 0.3, 3), 20, 400);
  const secPerBeat = 60 / bpm;

  const events: PlayEvent[] = [];

  for (const note of score.notes) {
    const beat = note.start;
    const beatInBar = ((beat % beatsPerBar) + beatsPerBar) % beatsPerBar;

    let placed = beat + swingOffset(beat, clamp(perf.swing, 0, 1));
    placed += clamp(perf.laidBack, -0.5, 0.5) * 0.12;
    placed += rng.normal() * clamp(perf.timingJitter, 0, 1) * 0.045;

    const tempoWarp = rubatoScale(beat, beatsPerBar, clamp(perf.rubato, 0, 1));
    const time = Math.max(0, placed * secPerBeat * tempoWarp);

    // Articulation reshapes length between crisp and overlapping.
    const artic = clamp(perf.articulation, 0, 1);
    const held = note.duration * (0.35 + artic * 0.85);
    const duration = Math.max(0.05, held * secPerBeat);

    // Dynamics: notated velocity, then metric accents, then humanising.
    const isDownbeat = Math.abs(beatInBar) < 0.12;
    const isBackbeat = Math.abs(beatInBar - 1) < 0.12 || Math.abs(beatInBar - 3) < 0.12;
    let level = 0.55 + (note.velocity - 0.55) * clamp(perf.dynamicRange, 0, 1.5);
    if (isDownbeat) level += 0.18 * clamp(perf.accent, 0, 1);
    if (isBackbeat) level += 0.14 * clamp(perf.backbeat, 0, 1);
    level += rng.normal() * clamp(perf.velocityJitter, 0, 1) * 0.09;
    level = clamp(level, 0.04, 1);

    const brightness = clamp(
      perf.brightness + (note.pitch - 60) / 240 + rng.normal() * 0.03,
      0,
      1,
    );

    events.push({
      time,
      duration,
      pitch: note.pitch,
      frequency: midiToFrequency(note.pitch),
      gain: level * 0.32,
      brightness,
      voice: note.voice,
      beat,
    });

    // Octave doubling in the left hand — a voicing choice, not a new note.
    if (note.voice === 1 && perf.bassOctave > 0 && rng.next() < perf.bassOctave) {
      const low = note.pitch - 12;
      if (low >= 21) {
        events.push({
          time,
          duration,
          pitch: low,
          frequency: midiToFrequency(low),
          gain: level * 0.2,
          brightness: brightness * 0.6,
          voice: 1,
          beat,
        });
      }
    }
  }

  events.sort((a, b) => a.time - b.time);
  return events;
}

export function performanceDurationSeconds(events: PlayEvent[]): number {
  let end = 0;
  for (const e of events) end = Math.max(end, e.time + e.duration);
  return end + 0.5;
}
