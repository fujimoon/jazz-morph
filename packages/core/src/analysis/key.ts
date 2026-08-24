/** Key estimation with Krumhansl-Schmuckler profile correlation. */

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

/** Circle-of-fifths position for each major tonic, indexed by pitch class. */
const FIFTHS_FOR_MAJOR = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];

function correlate(chroma: number[], profile: number[], rotation: number): number {
  const n = 12;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += chroma[(i + rotation) % n];
    meanB += profile[i];
  }
  meanA /= n;
  meanB /= n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const a = chroma[(i + rotation) % n] - meanA;
    const b = profile[i] - meanB;
    num += a * b;
    da += a * a;
    db += b * b;
  }
  const den = Math.sqrt(da * db);
  return den < 1e-9 ? 0 : num / den;
}

export interface KeyEstimate {
  tonic: number;
  mode: 'major' | 'minor';
  /** Signature position on the circle of fifths, for notation. */
  fifths: number;
  confidence: number;
}

/** `chroma` is a 12-slot pitch-class energy histogram. */
export function estimateKey(chroma: number[]): KeyEstimate {
  let best: KeyEstimate = { tonic: 0, mode: 'major', fifths: 0, confidence: 0 };
  let bestScore = -Infinity;
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as const) {
      const score = correlate(chroma, mode === 'major' ? MAJOR_PROFILE : MINOR_PROFILE, tonic);
      if (score > bestScore) {
        bestScore = score;
        // A minor key shares its signature with the major a minor third up.
        const relativeMajor = mode === 'major' ? tonic : (tonic + 3) % 12;
        best = {
          tonic,
          mode,
          fifths: FIFTHS_FOR_MAJOR[relativeMajor],
          confidence: score,
        };
      }
    }
  }
  return best;
}

export function chromaFromPitches(pitches: number[], weights?: number[]): number[] {
  const chroma = new Array(12).fill(0);
  pitches.forEach((p, i) => {
    const pc = ((Math.round(p) % 12) + 12) % 12;
    chroma[pc] += weights ? weights[i] : 1;
  });
  return chroma;
}

/** Scale degrees present in a major/minor key, as pitch classes. */
export function scalePitchClasses(tonic: number, mode: 'major' | 'minor'): Set<number> {
  const steps = mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  return new Set(steps.map((s) => (tonic + s) % 12));
}
