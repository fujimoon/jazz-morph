/**
 * AudioBuffer -> MP3 (and WAV as a fallback / lossless option).
 *
 * lamejs only accepts the MPEG sample rates, so anything else gets resampled
 * with linear interpolation before encoding.
 */

import { Mp3Encoder } from '@breezystack/lamejs';

const LAME_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

function nearestSupportedRate(rate: number): number {
  if (LAME_RATES.includes(rate)) return rate;
  let best = 44100;
  let bestDist = Infinity;
  for (const r of LAME_RATES) {
    const d = Math.abs(r - rate);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  }
  return best;
}

function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input;
  const ratio = to / from;
  const outLen = Math.max(1, Math.round(input.length * ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i / ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function toInt16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export interface Mp3Options {
  /** Bitrate in kbps. 192 is a good default for musical material. */
  kbps?: number;
}

/** Encode planar float channels to an MP3 byte array. */
export function encodeMp3(
  channelData: Float32Array[],
  sampleRate: number,
  opts: Mp3Options = {},
): Uint8Array {
  const kbps = opts.kbps ?? 192;
  const targetRate = nearestSupportedRate(sampleRate);
  const channels = Math.min(2, channelData.length);

  const left = toInt16(resample(channelData[0], sampleRate, targetRate));
  const right =
    channels === 2 ? toInt16(resample(channelData[1], sampleRate, targetRate)) : null;

  const encoder = new Mp3Encoder(channels, targetRate, kbps);
  const chunks: Uint8Array[] = [];
  const block = 1152;

  for (let i = 0; i < left.length; i += block) {
    const l = left.subarray(i, i + block);
    const chunk = right
      ? encoder.encodeBuffer(l, right.subarray(i, i + block))
      : encoder.encodeBuffer(l);
    if (chunk.length > 0) chunks.push(new Uint8Array(chunk));
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(new Uint8Array(tail));

  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export function encodeMp3FromAudioBuffer(buffer: AudioBuffer, opts: Mp3Options = {}): Uint8Array {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < Math.min(2, buffer.numberOfChannels); ch++) {
    channels.push(buffer.getChannelData(ch));
  }
  if (channels.length === 0) throw new Error('encodeMp3: buffer has no channels');
  return encodeMp3(channels, buffer.sampleRate, opts);
}

/** 16-bit PCM WAV, used as the fallback export format. */
export function encodeWav(channelData: Float32Array[], sampleRate: number): Uint8Array {
  const channels = channelData.length;
  const frames = channelData[0].length;
  const dataBytes = frames * channels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const s = Math.max(-1, Math.min(1, channelData[ch][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

export function encodeWavFromAudioBuffer(buffer: AudioBuffer): Uint8Array {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) channels.push(buffer.getChannelData(ch));
  return encodeWav(channels, buffer.sampleRate);
}
