/**
 * Offline rendering of the audio-edit chain.
 *
 * The knobs the UI exposes (pitch, tempo, bass/mid/treble, width, reverb, gain)
 * all land here. Pitch and tempo are decoupled: we time-stretch in JS with the
 * phase vocoder and then let the resampler in AudioBufferSourceNode do the
 * frequency shift, so changing pitch does not change duration and vice versa.
 */

import { timeStretchChannel } from './phaseVocoder';

export interface AudioEdit {
  /** Transpose, in semitones. Fractional values are fine. */
  pitchSemitones: number;
  /** 1 = original speed, 2 = twice as fast. Does not affect pitch. */
  tempoRatio: number;
  bassDb: number;
  midDb: number;
  trebleDb: number;
  /** 0 = mono, 1 = untouched, 2 = exaggerated stereo. */
  stereoWidth: number;
  /** 0..1 dry/wet for the synthetic room. */
  reverbMix: number;
  outputGainDb: number;
}

export const defaultAudioEdit: AudioEdit = {
  pitchSemitones: 0,
  tempoRatio: 1,
  bassDb: 0,
  midDb: 0,
  trebleDb: 0,
  stereoWidth: 1,
  reverbMix: 0,
  outputGainDb: 0,
};

export function isIdentityEdit(e: AudioEdit): boolean {
  return (
    Math.abs(e.pitchSemitones) < 1e-4 &&
    Math.abs(e.tempoRatio - 1) < 1e-4 &&
    Math.abs(e.bassDb) < 1e-4 &&
    Math.abs(e.midDb) < 1e-4 &&
    Math.abs(e.trebleDb) < 1e-4 &&
    Math.abs(e.stereoWidth - 1) < 1e-4 &&
    e.reverbMix < 1e-4 &&
    Math.abs(e.outputGainDb) < 1e-4
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Mid/side width control, applied in place on a stereo pair. */
function applyWidth(left: Float32Array, right: Float32Array, width: number): void {
  const w = clamp(width, 0, 2);
  for (let i = 0; i < left.length; i++) {
    const mid = (left[i] + right[i]) * 0.5;
    const side = (left[i] - right[i]) * 0.5 * w;
    left[i] = mid + side;
    right[i] = mid - side;
  }
}

/** Exponentially decaying noise burst — a cheap but convincing small room. */
function makeImpulse(ctx: BaseAudioContext, seconds = 1.8, decay = 3.2): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
    }
  }
  return buf;
}

export interface RenderProgress {
  (stage: string, ratio: number): void;
}

/**
 * Render `source` through the edit chain and return a new AudioBuffer.
 *
 * `OfflineAudioContextCtor` is injected so the same code runs in the Electron
 * renderer and in the browser without touching globals directly.
 */
export async function renderEdit(
  source: AudioBuffer,
  edit: AudioEdit,
  onProgress?: RenderProgress,
): Promise<AudioBuffer> {
  const pitchRatio = Math.pow(2, clamp(edit.pitchSemitones, -24, 24) / 12);
  const tempoRatio = clamp(edit.tempoRatio, 0.25, 4);
  // Stretch first so that resampling by pitchRatio lands on the target tempo.
  const stretch = pitchRatio / tempoRatio;

  const channels = Math.min(2, source.numberOfChannels);
  const stretched: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) {
    onProgress?.('time-stretch', ch / channels);
    const input = source.getChannelData(ch);
    stretched.push(
      Math.abs(stretch - 1) < 1e-4
        ? Float32Array.from(input)
        : timeStretchChannel(input, { factor: stretch }),
    );
  }
  if (channels === 2 && Math.abs(edit.stereoWidth - 1) > 1e-4) {
    applyWidth(stretched[0], stretched[1], edit.stereoWidth);
  }

  onProgress?.('render', 0.5);

  const stretchedLength = stretched[0].length;
  const outLength = Math.max(1, Math.ceil(stretchedLength / pitchRatio) + 1024);

  const Offline: typeof OfflineAudioContext =
    (globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext })
      .OfflineAudioContext;
  const ctx = new Offline(channels, outLength, source.sampleRate);

  const buf = ctx.createBuffer(channels, stretchedLength, source.sampleRate);
  for (let ch = 0; ch < channels; ch++) buf.getChannelData(ch).set(stretched[ch]);

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = pitchRatio;

  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = 220;
  low.gain.value = clamp(edit.bassDb, -24, 24);

  const mid = ctx.createBiquadFilter();
  mid.type = 'peaking';
  mid.frequency.value = 1200;
  mid.Q.value = 0.8;
  mid.gain.value = clamp(edit.midDb, -24, 24);

  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = 3800;
  high.gain.value = clamp(edit.trebleDb, -24, 24);

  const outGain = ctx.createGain();
  outGain.gain.value = Math.pow(10, clamp(edit.outputGainDb, -36, 12) / 20);

  src.connect(low);
  low.connect(mid);
  mid.connect(high);

  const wetAmount = clamp(edit.reverbMix, 0, 1);
  if (wetAmount > 1e-4) {
    const dry = ctx.createGain();
    dry.gain.value = 1 - wetAmount * 0.5;
    const wet = ctx.createGain();
    wet.gain.value = wetAmount;
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx);
    high.connect(dry);
    dry.connect(outGain);
    high.connect(conv);
    conv.connect(wet);
    wet.connect(outGain);
  } else {
    high.connect(outGain);
  }
  outGain.connect(ctx.destination);
  src.start(0);

  const rendered = await ctx.startRendering();
  onProgress?.('done', 1);
  return rendered;
}
