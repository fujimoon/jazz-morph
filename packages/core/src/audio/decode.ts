/** MP3/WAV decoding and waveform reduction for the UI. */

let sharedCtx: AudioContext | null = null;

/** Lazily created, shared AudioContext. Resumed on demand after a gesture. */
export function audioContext(): AudioContext {
  if (!sharedCtx) {
    const Ctor: typeof AudioContext =
      (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext ??
      (globalThis as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

export async function ensureRunning(): Promise<void> {
  const ctx = audioContext();
  if (ctx.state === 'suspended') await ctx.resume();
}

export async function decodeAudioFile(data: ArrayBuffer): Promise<AudioBuffer> {
  const ctx = audioContext();
  // decodeAudioData detaches the buffer on some engines, so hand it a copy.
  return await ctx.decodeAudioData(data.slice(0));
}

/**
 * Reduce a buffer to `buckets` min/max pairs for waveform drawing.
 * Returns interleaved [min0, max0, min1, max1, ...] in -1..1.
 */
export function waveformPeaks(buffer: AudioBuffer, buckets = 1200): Float32Array {
  const out = new Float32Array(buckets * 2);
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const per = Math.max(1, Math.floor(frames / buckets));
  const data: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) data.push(buffer.getChannelData(ch));

  for (let b = 0; b < buckets; b++) {
    const start = b * per;
    const end = Math.min(frames, start + per);
    let min = 0;
    let max = 0;
    for (let i = start; i < end; i++) {
      let sum = 0;
      for (let ch = 0; ch < channels; ch++) sum += data[ch][i];
      const v = sum / channels;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    out[b * 2] = min;
    out[b * 2 + 1] = max;
  }
  return out;
}

/** Sum all channels to a single mono track — what the transcriber analyses. */
export function toMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const out = new Float32Array(frames);
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < frames; i++) out[i] += data[i];
  }
  if (channels > 1) for (let i = 0; i < frames; i++) out[i] /= channels;
  return out;
}
