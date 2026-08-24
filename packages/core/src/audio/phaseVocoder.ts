/**
 * Phase-vocoder time stretching.
 *
 * Pitch shifting is built on top of this: stretch by `r`, then resample by `r`
 * (via AudioBufferSourceNode.playbackRate) and the duration comes back to the
 * original while every partial has moved up by `r`. See audio/process.ts.
 */

import { fft, hann, principalArg } from '../analysis/fft';

export interface StretchOptions {
  /** Output length / input length. 2 = twice as long (half speed). */
  factor: number;
  frameSize?: number;
  /** Analysis hop as a fraction of frameSize. 1/4 gives good quality. */
  overlap?: number;
}

/**
 * Stretch a single channel of audio in time without changing its pitch.
 *
 * Standard analysis/synthesis loop: take overlapping frames, keep the
 * magnitude, integrate the *true* instantaneous frequency into a running
 * synthesis phase so successive output frames stay coherent.
 */
export function timeStretchChannel(input: Float32Array, opts: StretchOptions): Float32Array {
  const factor = Math.max(0.25, Math.min(4, opts.factor));
  if (Math.abs(factor - 1) < 1e-4) return input.slice();

  const n = opts.frameSize ?? 2048;
  const overlap = opts.overlap ?? 0.25;
  const analysisHop = Math.max(1, Math.round(n * overlap));
  const synthesisHop = Math.max(1, Math.round(analysisHop * factor));

  const window = hann(n);
  const bins = (n >> 1) + 1;

  const frameCount = Math.max(1, Math.floor((input.length - n) / analysisHop) + 1);
  const outLength = (frameCount - 1) * synthesisHop + n;
  const out = new Float32Array(outLength);
  const norm = new Float32Array(outLength);

  const lastPhase = new Float32Array(bins);
  const sumPhase = new Float32Array(bins);
  const expectedDelta = (2 * Math.PI * analysisHop) / n;

  const re = new Float32Array(n);
  const im = new Float32Array(n);
  const mag = new Float32Array(bins);
  const freq = new Float32Array(bins);

  for (let f = 0; f < frameCount; f++) {
    const inOffset = f * analysisHop;

    re.fill(0);
    im.fill(0);
    for (let i = 0; i < n; i++) {
      const s = inOffset + i;
      re[i] = s < input.length ? input[s] * window[i] : 0;
    }
    fft(re, im, false);

    // --- analysis: magnitude + deviation-corrected bin frequency ---
    for (let k = 0; k < bins; k++) {
      const phase = Math.atan2(im[k], re[k]);
      mag[k] = Math.hypot(re[k], im[k]);
      const delta = principalArg(phase - lastPhase[k] - k * expectedDelta);
      lastPhase[k] = phase;
      // true frequency of this bin, in radians per analysis hop
      freq[k] = k * expectedDelta + delta;
    }

    // --- synthesis: advance phase by the stretched hop ---
    for (let k = 0; k < bins; k++) {
      sumPhase[k] = principalArg(sumPhase[k] + (freq[k] * synthesisHop) / analysisHop);
      re[k] = mag[k] * Math.cos(sumPhase[k]);
      im[k] = mag[k] * Math.sin(sumPhase[k]);
    }
    // rebuild the Hermitian-symmetric upper half
    for (let k = bins; k < n; k++) {
      re[k] = re[n - k];
      im[k] = -im[n - k];
    }

    fft(re, im, true);

    const outOffset = f * synthesisHop;
    for (let i = 0; i < n; i++) {
      const o = outOffset + i;
      if (o >= outLength) break;
      out[o] += re[i] * window[i];
      norm[o] += window[i] * window[i];
    }
  }

  for (let i = 0; i < outLength; i++) {
    if (norm[i] > 1e-6) out[i] /= norm[i];
  }
  return out;
}
