/**
 * Notation layout: turning a Score into positioned glyphs.
 *
 * Kept separate from the PDF writer so the same layout can drive an on-screen
 * renderer later without dragging jsPDF into the UI bundle.
 */

import type { Note, Score } from './model';

/** letter index 0..6 = C D E F G A B, alter in semitones. */
export interface Spelling {
  letter: number;
  alter: number;
  octave: number;
}

const SHARP_SPELL: [number, number][] = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
  [2, 0],
  [3, 0],
  [3, 1],
  [4, 0],
  [4, 1],
  [5, 0],
  [5, 1],
  [6, 0],
];
const FLAT_SPELL: [number, number][] = [
  [0, 0],
  [1, -1],
  [1, 0],
  [2, -1],
  [2, 0],
  [3, 0],
  [4, -1],
  [4, 0],
  [5, -1],
  [5, 0],
  [6, -1],
  [6, 0],
];

/** Sharps appear in the order F C G D A E B; flats in the reverse order. */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];

export function keySignatureAlters(fifths: number): Map<number, number> {
  const alters = new Map<number, number>();
  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) alters.set(SHARP_ORDER[i], 1);
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, -fifths); i++) alters.set(FLAT_ORDER[i], -1);
  }
  return alters;
}

export function spell(pitch: number, preferFlats: boolean): Spelling {
  const p = Math.round(pitch);
  const pc = ((p % 12) + 12) % 12;
  const table = preferFlats ? FLAT_SPELL : SHARP_SPELL;
  const [letter, alter] = table[pc];
  // The spelling can borrow from the neighbouring octave (e.g. Cb / B#).
  const naturalPc = [0, 2, 4, 5, 7, 9, 11][letter];
  let octave = Math.floor(p / 12) - 1;
  const impliedPc = (naturalPc + alter + 12) % 12;
  if (impliedPc !== pc) octave += 0; // table is consistent; kept for clarity
  return { letter, alter, octave };
}

/** Diatonic staff step: monotonic in pitch, one unit per staff position. */
export function diatonicStep(s: Spelling): number {
  return s.octave * 7 + s.letter;
}

export const TREBLE_BOTTOM_STEP = diatonicStep({ letter: 2, alter: 0, octave: 4 }); // E4
export const BASS_BOTTOM_STEP = diatonicStep({ letter: 4, alter: 0, octave: 2 }); // G2

export type NoteHeadType = 'whole' | 'half' | 'quarter';

export interface DurationGlyph {
  head: NoteHeadType;
  /** Number of flags / beams. 0 = quarter or longer. */
  flags: number;
  dotted: boolean;
  /** Canonical length in beats this glyph represents. */
  beats: number;
}

const DURATION_TABLE: DurationGlyph[] = [
  { head: 'whole', flags: 0, dotted: false, beats: 4 },
  { head: 'half', flags: 0, dotted: true, beats: 3 },
  { head: 'half', flags: 0, dotted: false, beats: 2 },
  { head: 'quarter', flags: 0, dotted: true, beats: 1.5 },
  { head: 'quarter', flags: 0, dotted: false, beats: 1 },
  { head: 'quarter', flags: 1, dotted: true, beats: 0.75 },
  { head: 'quarter', flags: 1, dotted: false, beats: 0.5 },
  { head: 'quarter', flags: 2, dotted: false, beats: 0.25 },
];

/** Nearest notatable duration, chosen in log space so ratios matter. */
export function durationGlyph(beats: number): DurationGlyph {
  let best = DURATION_TABLE[4];
  let bestDist = Infinity;
  for (const cand of DURATION_TABLE) {
    const d = Math.abs(Math.log2(Math.max(0.05, beats) / cand.beats));
    if (d < bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  return best;
}

export interface LaidOutNote {
  note: Note;
  glyph: DurationGlyph;
  step: number;
  /** Accidental to draw, or null when the key signature already covers it. */
  accidental: -1 | 0 | 1 | null;
  /** Half-space offset from the staff's bottom line. */
  offset: number;
}

export interface Measure {
  index: number;
  startBeat: number;
  beats: number;
  treble: LaidOutNote[];
  bass: LaidOutNote[];
}

export function layoutMeasures(score: Score): Measure[] {
  const beatsPerBar = score.timeSignature[0];
  const preferFlats = score.keyFifths < 0;
  const keyAlters = keySignatureAlters(score.keyFifths);

  let lastBeat = 0;
  for (const n of score.notes) lastBeat = Math.max(lastBeat, n.start + n.duration);
  const barCount = Math.max(1, Math.ceil(lastBeat / beatsPerBar));

  const measures: Measure[] = [];
  for (let i = 0; i < barCount; i++) {
    measures.push({
      index: i,
      startBeat: i * beatsPerBar,
      beats: beatsPerBar,
      treble: [],
      bass: [],
    });
  }

  for (const note of score.notes) {
    const barIndex = Math.min(barCount - 1, Math.floor(note.start / beatsPerBar));
    const sp = spell(note.pitch, preferFlats);
    const step = diatonicStep(sp);
    const keyAlter = keyAlters.get(sp.letter) ?? 0;
    const accidental = sp.alter === keyAlter ? null : ((sp.alter as -1 | 0 | 1) ?? 0);
    const bottom = note.voice === 0 ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP;
    const laid: LaidOutNote = {
      note,
      glyph: durationGlyph(note.duration),
      step,
      accidental,
      offset: step - bottom,
    };
    (note.voice === 0 ? measures[barIndex].treble : measures[barIndex].bass).push(laid);
  }

  for (const m of measures) {
    m.treble.sort((a, b) => a.note.start - b.note.start || a.step - b.step);
    m.bass.sort((a, b) => a.note.start - b.note.start || a.step - b.step);
  }
  return measures;
}

/**
 * Group consecutive flagged notes that share a beat so they can be beamed.
 * Returns index ranges into the staff's note list.
 */
export function beamGroups(notes: LaidOutNote[], beatsPerBar: number): [number, number][] {
  const groups: [number, number][] = [];
  let i = 0;
  while (i < notes.length) {
    const cur = notes[i];
    if (cur.glyph.flags === 0) {
      i++;
      continue;
    }
    const beat = Math.floor(cur.note.start);
    let j = i;
    while (
      j + 1 < notes.length &&
      notes[j + 1].glyph.flags > 0 &&
      Math.floor(notes[j + 1].note.start) === beat &&
      notes[j + 1].note.start > notes[j].note.start
    ) {
      j++;
    }
    if (j > i) groups.push([i, j]);
    i = j + 1;
  }
  void beatsPerBar;
  return groups;
}
