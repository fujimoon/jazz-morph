/**
 * The score genome: numbers that change *the piece itself*.
 *
 * Two layers:
 *   - `globals`: ~14 musically meaningful macro genes (key, density,
 *     chromaticism, syncopation, blueness, ...). Moving one rewrites notes.
 *   - `matrix`: the raw per-note numbers [pitch, start, duration, velocity].
 *     This is the score, as numbers, editable cell by cell.
 *
 * `applyScoreGenome` is a pure function of (matrix, globals) so the emergence
 * engine can mutate numbers and hear the result deterministically.
 */

import { estimateKey, chromaFromPitches, scalePitchClasses } from '../analysis/key';
import { type Note, type Score, noteId, sortNotes } from '../score/model';
import { mulberry32 } from './rng';

export interface GeneSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** Short note on what moving this gene does to the music. */
  hint: string;
  integer?: boolean;
}

export const SCORE_GENES: GeneSpec[] = [
  { key: 'transpose', label: 'Transpose', min: -12, max: 12, step: 1, integer: true, hint: '全体を半音単位で移調する' },
  { key: 'keyFifths', label: 'Key (fifths)', min: -7, max: 7, step: 1, integer: true, hint: '調号の位置。臨時記号の綴りと音階補正が変わる' },
  { key: 'bpm', label: 'Tempo (BPM)', min: 40, max: 240, step: 1, hint: '楽譜上のテンポ指定' },
  { key: 'meterBeats', label: 'Beats / bar', min: 2, max: 7, step: 1, integer: true, hint: '拍子の分子。小節線の位置が変わる' },
  { key: 'density', label: 'Density', min: 0, max: 2, step: 0.01, hint: '<1 で音を間引き、>1 で装飾音を追加' },
  { key: 'chromaticism', label: 'Chromaticism', min: 0, max: 1, step: 0.01, hint: '1 = 採譜どおり音階外を許容、0 = すべて音階内へ補正' },
  { key: 'blueness', label: 'Blueness', min: 0, max: 1, step: 0.01, hint: '3rd/5th/7th をブルーノートへ寄せる' },
  { key: 'contourStretch', label: 'Contour stretch', min: 0.3, max: 2.2, step: 0.01, hint: '隣り合う音の音程を伸縮させる（旋律の動きの大きさ）' },
  { key: 'registerCenter', label: 'Register centre', min: 36, max: 88, step: 1, hint: '曲全体の音域の中心 (MIDI)。1.0 の既定値は採譜結果の平均' },
  { key: 'registerSpread', label: 'Register spread', min: 0.2, max: 2.5, step: 0.01, hint: '中心からの広がり。1 = 原曲どおり' },
  { key: 'syncopation', label: 'Syncopation', min: 0, max: 1, step: 0.01, hint: '拍から前後にずらして書き直す' },
  { key: 'grid', label: 'Notation grid', min: 0.125, max: 1, step: 0.125, hint: '譜面上の最小単位 (拍)' },
  { key: 'motifRepeat', label: 'Motif repeat', min: 0, max: 1, step: 0.01, hint: '直前の小節をどれだけ引き継ぐか' },
  { key: 'harmonize', label: 'Harmonise', min: 0, max: 1, step: 0.01, hint: '3度/6度下のハモリを重ねる' },
  { key: 'seed', label: 'Seed', min: 1, max: 99999, step: 1, integer: true, hint: '確率的な書き換えの乱数種' },
];

export type ScoreGlobals = Record<string, number>;

export interface ScoreGenome {
  globals: ScoreGlobals;
  /** One row per note: [pitch, startBeat, durationBeats, velocity, voice]. */
  matrix: number[][];
  title: string;
  composer: string;
}

export const MATRIX_COLUMNS = ['pitch', 'start', 'dur', 'vel', 'staff'] as const;

export function defaultScoreGlobals(): ScoreGlobals {
  return {
    transpose: 0,
    keyFifths: 0,
    bpm: 120,
    meterBeats: 4,
    density: 1,
    chromaticism: 1,
    blueness: 0,
    contourStretch: 1,
    registerCenter: 60,
    registerSpread: 1,
    syncopation: 0,
    grid: 0.25,
    motifRepeat: 0,
    harmonize: 0,
    seed: 1234,
  };
}

/** Derive a genome from a transcribed score. This is the "encode" direction. */
export function scoreToGenome(score: Score): ScoreGenome {
  const pitches = score.notes.map((n) => n.pitch);
  const mean = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 60;
  const variance = pitches.length
    ? pitches.reduce((a, b) => a + (b - mean) * (b - mean), 0) / pitches.length
    : 36;
  const key = estimateKey(chromaFromPitches(pitches));
  const inScale = scalePitchClasses(key.tonic, key.mode);
  const outside = pitches.filter((p) => !inScale.has(((p % 12) + 12) % 12)).length;

  const globals: ScoreGlobals = {
    ...defaultScoreGlobals(),
    keyFifths: score.keyFifths,
    bpm: score.bpm,
    meterBeats: score.timeSignature[0],
    // The exact mean, so the default genome is an identity transform: pitch =
    // centre + (pitch - mean) * 1. Rounding here would detune the whole piece.
    registerCenter: mean,
    registerSpread: 1,
    contourStretch: 1,
    // 1 keeps the transcription verbatim; the measured ratio is exposed
    // separately as a read-only statistic via `outsideScaleRatio`.
    chromaticism: 1,
    seed: 1234,
  };
  void variance;
  void outside;

  return {
    globals,
    matrix: score.notes.map((n) => [n.pitch, n.start, n.duration, n.velocity, n.voice]),
    title: score.title,
    composer: score.composer,
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function snapToScale(pitch: number, allowed: Set<number>, chromaticism: number, r: number): number {
  const pc = ((Math.round(pitch) % 12) + 12) % 12;
  if (allowed.has(pc)) return Math.round(pitch);
  // High chromaticism keeps the outside note; low chromaticism pulls it in.
  if (r < chromaticism) return Math.round(pitch);
  for (let d = 1; d <= 3; d++) {
    if (allowed.has((pc + d) % 12)) return Math.round(pitch) + d;
    if (allowed.has((pc - d + 12) % 12)) return Math.round(pitch) - d;
  }
  return Math.round(pitch);
}

/**
 * Scale every melodic interval by `stretch`, per staff, anchored on each
 * staff's first note. `stretch` 1 returns the input pitches unchanged, which is
 * what makes the default genome an exact identity transform; 2 doubles every
 * leap, 0.5 flattens the line toward a monotone.
 *
 * Distinct from `registerSpread`, which scales distance from the piece's centre
 * without touching how far consecutive notes move.
 */
function shapeContour(rows: number[][], stretch: number): number[] {
  const out = new Array<number>(rows.length);
  if (Math.abs(stretch - 1) < 1e-9) {
    for (let i = 0; i < rows.length; i++) out[i] = rows[i][0];
    return out;
  }

  const byStaff = new Map<number, number[]>();
  for (let i = 0; i < rows.length; i++) {
    const staff = (rows[i][4] ?? 0) > 0.5 ? 1 : 0;
    const list = byStaff.get(staff);
    if (list) list.push(i);
    else byStaff.set(staff, [i]);
  }

  for (const indices of byStaff.values()) {
    indices.sort((a, b) => rows[a][1] - rows[b][1] || rows[a][0] - rows[b][0]);
    out[indices[0]] = rows[indices[0]][0];
    for (let k = 1; k < indices.length; k++) {
      const prev = indices[k - 1];
      const cur = indices[k];
      const interval = rows[cur][0] - rows[prev][0];
      out[cur] = out[prev] + interval * stretch;
    }
  }
  return out;
}

/** Blues inflection: bend the 3rd, 5th and 7th degrees downward. */
function blueShift(pitch: number, tonic: number, amount: number, r: number): number {
  if (amount <= 0 || r > amount) return pitch;
  const degree = (((Math.round(pitch) - tonic) % 12) + 12) % 12;
  if (degree === 4 || degree === 11 || degree === 7) return Math.round(pitch) - 1;
  return pitch;
}

/**
 * Decode: numbers -> Score. Deterministic given the same genome.
 *
 * The order of operations matters musically: register/contour first (they set
 * the shape), then scale correction and blues bending (they set the colour),
 * then rhythm, then density and harmony (they add material).
 */
export function applyScoreGenome(genome: ScoreGenome): Score {
  const g = genome.globals;
  const rng = mulberry32(Math.round(g.seed) || 1);
  const grid = clamp(g.grid, 0.0625, 1);
  const meterBeats = Math.max(2, Math.round(g.meterBeats));

  // The key the corrections aim at, derived from the signature.
  const tonicFromFifths = ((g.keyFifths * 7) % 12 + 12) % 12;
  const allowed = scalePitchClasses(tonicFromFifths, 'major');

  const rows = genome.matrix;
  const shaped = shapeContour(rows, clamp(g.contourStretch, 0.2, 3));
  const shapedMean = shaped.length
    ? shaped.reduce((a, b) => a + b, 0) / shaped.length
    : 60;

  let notes: Note[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    let pitch = row[0];
    let start = row[1];
    let dur = Math.max(grid, row[2]);
    const vel = clamp(row[3] ?? 0.8, 0.05, 1);
    const staff = (row[4] ?? 0) > 0.5 ? 1 : 0;

    // --- shape: re-centre and widen/narrow the stretched contour ---
    pitch =
      g.registerCenter +
      (shaped[i] - shapedMean) * clamp(g.registerSpread, 0.1, 3) +
      g.transpose;

    // --- colour ---
    pitch = snapToScale(pitch, allowed, clamp(g.chromaticism, 0, 1), rng.next());
    pitch = blueShift(pitch, tonicFromFifths, clamp(g.blueness, 0, 1), rng.next());
    pitch = clamp(Math.round(pitch), 21, 108);

    // --- rhythm ---
    if (g.syncopation > 0) {
      const push = (rng.next() < g.syncopation ? 1 : 0) * (rng.next() < 0.5 ? -1 : 1);
      start += push * grid * (1 + Math.floor(rng.next() * 2));
    }
    start = Math.max(0, Math.round(start / grid) * grid);
    dur = Math.max(grid, Math.round(dur / grid) * grid);

    // --- motif carry-over: pull a note toward its counterpart one bar back ---
    if (g.motifRepeat > 0 && start >= meterBeats) {
      const prior = notes.find(
        (n) => Math.abs(n.start - (start - meterBeats)) < grid * 0.51 && n.voice === staff,
      );
      if (prior && rng.next() < g.motifRepeat) {
        pitch = prior.pitch;
        dur = prior.duration;
      }
    }

    // --- density: thin out or ornament ---
    if (g.density < 1 && rng.next() > g.density) continue;

    notes.push({ id: noteId(), pitch, start, duration: dur, velocity: vel, voice: staff });

    if (g.density > 1 && rng.next() < g.density - 1 && dur >= grid * 2) {
      // Neighbouring grace note in the second half of the parent's duration.
      const step = rng.next() < 0.5 ? 2 : -2;
      notes.push({
        id: noteId(),
        pitch: snapToScale(pitch + step, allowed, g.chromaticism, rng.next()),
        start: start + dur / 2,
        duration: Math.max(grid, dur / 2),
        velocity: vel * 0.75,
        voice: staff,
      });
    }

    if (g.harmonize > 0 && rng.next() < g.harmonize) {
      const interval = rng.next() < 0.6 ? -3 : -4;
      notes.push({
        id: noteId(),
        pitch: snapToScale(pitch + interval, allowed, 0, 1),
        start,
        duration: dur,
        velocity: vel * 0.7,
        voice: staff,
      });
    }
  }

  notes = sortNotes(notes);

  return {
    title: genome.title,
    composer: genome.composer,
    bpm: clamp(g.bpm, 30, 300),
    timeSignature: [meterBeats, 4],
    keyFifths: Math.max(-7, Math.min(7, Math.round(g.keyFifths))),
    notes,
  };
}

/** Flatten to a plain vector for the evolution engine, plus the inverse. */
export function genomeToVector(genome: ScoreGenome): number[] {
  const globals = SCORE_GENES.map((s) => genome.globals[s.key] ?? 0);
  const matrix = genome.matrix.flat();
  return [...globals, ...matrix];
}

export function vectorToGenome(vector: number[], template: ScoreGenome): ScoreGenome {
  const globals: ScoreGlobals = { ...template.globals };
  SCORE_GENES.forEach((spec, i) => {
    let v = vector[i] ?? globals[spec.key];
    v = clamp(v, spec.min, spec.max);
    globals[spec.key] = spec.integer ? Math.round(v) : v;
  });
  const cols = MATRIX_COLUMNS.length;
  const rest = vector.slice(SCORE_GENES.length);
  const matrix: number[][] = [];
  for (let i = 0; i + cols <= rest.length; i += cols) {
    matrix.push(rest.slice(i, i + cols));
  }
  return { ...template, globals, matrix: matrix.length ? matrix : template.matrix };
}

export function clampGene(key: string, value: number): number {
  const spec = SCORE_GENES.find((s) => s.key === key);
  if (!spec) return value;
  const v = clamp(value, spec.min, spec.max);
  return spec.integer ? Math.round(v) : v;
}
