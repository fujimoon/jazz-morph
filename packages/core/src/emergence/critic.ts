/**
 * The musicality critic — the reward signal that keeps emergence from wandering
 * into noise. Every term is bounded 0..1 and has a plain musical meaning, so
 * the UI can show *why* a variation scored what it did.
 */

import { chromaFromPitches, estimateKey, scalePitchClasses } from '../analysis/key';
import type { Score } from '../score/model';

export interface CriticWeights {
  keyFit: number;
  melody: number;
  rhythm: number;
  range: number;
  consonance: number;
  density: number;
  contour: number;
  novelty: number;
}

export const defaultWeights: CriticWeights = {
  keyFit: 1.4,
  melody: 1.1,
  rhythm: 1.0,
  range: 0.8,
  consonance: 1.0,
  density: 0.9,
  contour: 1.2,
  novelty: 0.5,
};

export interface CriticScore {
  total: number;
  parts: Record<keyof CriticWeights, number>;
}

/** Consonance of an interval class, roughly after common-practice ranking. */
const INTERVAL_CONSONANCE = [1, 0.15, 0.4, 0.8, 0.85, 0.7, 0.2, 0.95, 0.8, 0.8, 0.45, 0.2];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function melodyLine(score: Score): { pitch: number; start: number }[] {
  // Top voice per onset — the line a listener actually follows.
  const byOnset = new Map<number, number>();
  for (const n of score.notes) {
    const key = Math.round(n.start * 8) / 8;
    const cur = byOnset.get(key);
    if (cur === undefined || n.pitch > cur) byOnset.set(key, n.pitch);
  }
  return [...byOnset.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, pitch]) => ({ start, pitch }));
}

function keyFitness(score: Score): number {
  if (score.notes.length === 0) return 0;
  const pitches = score.notes.map((n) => n.pitch);
  const key = estimateKey(chromaFromPitches(pitches));
  const allowed = scalePitchClasses(key.tonic, key.mode);
  let inside = 0;
  for (const p of pitches) if (allowed.has(((p % 12) + 12) % 12)) inside++;
  const ratio = inside / pitches.length;
  // A little chromaticism is jazz, not an error: peak the reward around 0.88.
  return clamp01(1 - Math.abs(ratio - 0.88) / 0.5);
}

function melodicSmoothness(score: Score): number {
  const line = melodyLine(score);
  if (line.length < 3) return 0.4;
  let good = 0;
  for (let i = 1; i < line.length; i++) {
    const leap = Math.abs(line[i].pitch - line[i - 1].pitch);
    // Steps and small leaps are ideal; anything over an octave is penalised.
    if (leap <= 2) good += 1;
    else if (leap <= 7) good += 0.85;
    else if (leap <= 12) good += 0.45;
    else good += Math.max(0, 0.2 - (leap - 12) * 0.02);
  }
  return clamp01(good / (line.length - 1));
}

function rhythmCoherence(score: Score): number {
  if (score.notes.length < 2) return 0.3;
  const beatsPerBar = score.timeSignature[0];
  const histogram = new Map<number, number>();
  for (const n of score.notes) {
    const pos = Math.round((((n.start % beatsPerBar) + beatsPerBar) % beatsPerBar) * 4) / 4;
    histogram.set(pos, (histogram.get(pos) ?? 0) + 1);
  }
  const total = score.notes.length;
  // Low entropy over metric positions = a groove; high entropy = mush.
  let entropy = 0;
  for (const count of histogram.values()) {
    const p = count / total;
    entropy -= p * Math.log2(p);
  }
  const maxEntropy = Math.log2(Math.max(2, beatsPerBar * 4));
  const structure = 1 - entropy / maxEntropy;

  // Reward a healthy share of onsets landing on a beat or its "and".
  let onGrid = 0;
  for (const n of score.notes) {
    const frac = n.start - Math.floor(n.start);
    if (Math.abs(frac) < 0.02 || Math.abs(frac - 0.5) < 0.02) onGrid++;
  }
  return clamp01(structure * 0.55 + (onGrid / total) * 0.45);
}

function rangeSanity(score: Score): number {
  if (score.notes.length === 0) return 0;
  let lo = Infinity;
  let hi = -Infinity;
  let outside = 0;
  for (const n of score.notes) {
    lo = Math.min(lo, n.pitch);
    hi = Math.max(hi, n.pitch);
    if (n.pitch < 28 || n.pitch > 100) outside++;
  }
  const span = hi - lo;
  // Two to four octaves is a comfortable piano span.
  const spanScore = clamp01(1 - Math.abs(span - 34) / 40);
  const outsidePenalty = outside / score.notes.length;
  return clamp01(spanScore * (1 - outsidePenalty));
}

function consonance(score: Score): number {
  const groups = new Map<number, number[]>();
  for (const n of score.notes) {
    const key = Math.round(n.start * 4) / 4;
    const arr = groups.get(key);
    if (arr) arr.push(n.pitch);
    else groups.set(key, [n.pitch]);
  }
  let sum = 0;
  let count = 0;
  for (const pitches of groups.values()) {
    if (pitches.length < 2) continue;
    for (let i = 0; i < pitches.length; i++) {
      for (let j = i + 1; j < pitches.length; j++) {
        const ic = Math.abs(pitches[i] - pitches[j]) % 12;
        sum += INTERVAL_CONSONANCE[ic];
        count++;
      }
    }
  }
  return count === 0 ? 0.6 : clamp01(sum / count);
}

function densityFit(score: Score, reference: Score): number {
  const beatsOf = (s: Score) => {
    let end = 0;
    for (const n of s.notes) end = Math.max(end, n.start + n.duration);
    return Math.max(1, end);
  };
  const a = score.notes.length / beatsOf(score);
  const b = reference.notes.length / beatsOf(reference);
  if (b <= 0) return 0.5;
  return clamp01(1 - Math.abs(Math.log2(Math.max(0.01, a) / b)) / 2);
}

/** Correlation between the two melodic contours, resampled to a common length. */
function contourSimilarity(score: Score, reference: Score): number {
  const a = melodyLine(score).map((p) => p.pitch);
  const b = melodyLine(reference).map((p) => p.pitch);
  if (a.length < 3 || b.length < 3) return 0.3;
  const n = 48;
  const sample = (arr: number[]) => {
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      out[i] = arr[Math.min(arr.length - 1, Math.floor((i / n) * arr.length))];
    }
    return out;
  };
  const sa = sample(a);
  const sb = sample(b);
  const meanA = sa.reduce((x, y) => x + y, 0) / n;
  const meanB = sb.reduce((x, y) => x + y, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = sa[i] - meanA;
    const y = sb[i] - meanB;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const den = Math.sqrt(da * db);
  const corr = den < 1e-9 ? 0 : num / den;
  return clamp01((corr + 1) / 2);
}

/** Rewards *some* distance from the reference, punishing both copies and chaos. */
function novelty(score: Score, reference: Score): number {
  const a = melodyLine(score).map((p) => p.pitch);
  const b = melodyLine(reference).map((p) => p.pitch);
  if (a.length === 0 || b.length === 0) return 0;
  const n = Math.min(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < n; i++) diff += Math.abs(a[i] - b[i]);
  const avg = diff / n;
  // Peak at ~3 semitones of average deviation.
  return clamp01(Math.exp(-Math.pow(avg - 3, 2) / 18));
}

export function evaluate(
  score: Score,
  reference: Score,
  weights: CriticWeights = defaultWeights,
): CriticScore {
  const parts: Record<keyof CriticWeights, number> = {
    keyFit: keyFitness(score),
    melody: melodicSmoothness(score),
    rhythm: rhythmCoherence(score),
    range: rangeSanity(score),
    consonance: consonance(score),
    density: densityFit(score, reference),
    contour: contourSimilarity(score, reference),
    novelty: novelty(score, reference),
  };

  let sum = 0;
  let wsum = 0;
  for (const k of Object.keys(parts) as (keyof CriticWeights)[]) {
    sum += parts[k] * weights[k];
    wsum += weights[k];
  }
  return { total: wsum > 0 ? sum / wsum : 0, parts };
}

/** Feature vector handed to the policy network as its observation. */
export function criticFeatures(score: CriticScore): number[] {
  return [
    score.parts.keyFit,
    score.parts.melody,
    score.parts.rhythm,
    score.parts.range,
    score.parts.consonance,
    score.parts.density,
    score.parts.contour,
    score.parts.novelty,
    score.total,
  ];
}
