/** The score data model. Everything downstream (PDF, playback, genome) reads this. */

export interface Note {
  id: string;
  /** MIDI note number. 60 = C4. */
  pitch: number;
  /** Onset in beats from the start of the piece. */
  start: number;
  /** Length in beats. */
  duration: number;
  /** 0..1. */
  velocity: number;
  /** 0 = treble staff, 1 = bass staff. */
  voice: 0 | 1;
}

export interface Score {
  title: string;
  composer: string;
  bpm: number;
  /** [beats per bar, beat unit]. */
  timeSignature: [number, number];
  /** Position on the circle of fifths: 0 = C, +1 = G, -1 = F. */
  keyFifths: number;
  notes: Note[];
}

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export function midiToName(pitch: number, preferFlats = false): string {
  const names = preferFlats ? FLAT_NAMES : SHARP_NAMES;
  const p = Math.round(pitch);
  return `${names[((p % 12) + 12) % 12]}${Math.floor(p / 12) - 1}`;
}

export function midiToFrequency(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

export function frequencyToMidi(freq: number): number {
  return 69 + 12 * Math.log2(Math.max(1e-6, freq) / 440);
}

export function keyName(fifths: number): string {
  const majors = [
    'Cb',
    'Gb',
    'Db',
    'Ab',
    'Eb',
    'Bb',
    'F',
    'C',
    'G',
    'D',
    'A',
    'E',
    'B',
    'F#',
    'C#',
  ];
  return `${majors[Math.max(0, Math.min(14, fifths + 7))]} major`;
}

export function keyUsesFlats(fifths: number): boolean {
  return fifths < 0;
}

export function emptyScore(): Score {
  return {
    title: 'Untitled',
    composer: '',
    bpm: 120,
    timeSignature: [4, 4],
    keyFifths: 0,
    notes: [],
  };
}

export function scoreDurationBeats(score: Score): number {
  let end = 0;
  for (const n of score.notes) end = Math.max(end, n.start + n.duration);
  const beatsPerBar = score.timeSignature[0];
  return Math.max(beatsPerBar, Math.ceil(end / beatsPerBar) * beatsPerBar);
}

export function beatsToSeconds(beats: number, bpm: number): number {
  return (beats * 60) / bpm;
}

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

let idCounter = 0;
export function noteId(): string {
  idCounter += 1;
  return `n${idCounter.toString(36)}`;
}

/** Snap onsets and durations to a grid expressed in beats (0.25 = sixteenths). */
export function quantizeScore(score: Score, grid: number): Score {
  if (grid <= 0) return score;
  return {
    ...score,
    notes: score.notes.map((n) => ({
      ...n,
      start: Math.round(n.start / grid) * grid,
      duration: Math.max(grid, Math.round(n.duration / grid) * grid),
    })),
  };
}

/** Split notes between the two staves at a pitch boundary (default middle C). */
export function assignVoices(score: Score, split = 60): Score {
  return {
    ...score,
    notes: score.notes.map((n) => ({ ...n, voice: n.pitch >= split ? 0 : 1 })),
  };
}
