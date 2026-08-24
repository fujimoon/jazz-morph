/**
 * A small additive piano-ish voice. Not a sampled instrument — the point is
 * that `brightness` and the envelope come straight from the performance
 * genome, so moving those sliders is audible immediately.
 */

import type { PlayEvent } from '../genome/performanceGenome';

export interface SynthOptions {
  attack: number;
  release: number;
  reverb: number;
}

export class Synth {
  private ctx: BaseAudioContext;
  private out: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  private convolver: ConvolverNode;

  constructor(ctx: BaseAudioContext, destination: AudioNode = ctx.destination) {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;

    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.makeImpulse(2.0, 3.0);

    this.out.connect(this.dry);
    this.out.connect(this.convolver);
    this.convolver.connect(this.wet);
    this.dry.connect(destination);
    this.wet.connect(destination);
    this.setReverb(0.3);
  }

  private makeImpulse(seconds: number, decay: number): AudioBuffer {
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * seconds));
    const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  setReverb(mix: number): void {
    const m = Math.max(0, Math.min(1, mix));
    this.dry.gain.value = 1 - m * 0.45;
    this.wet.gain.value = m * 0.85;
  }

  setMasterGain(gain: number): void {
    this.out.gain.value = Math.max(0, Math.min(2, gain));
  }

  /**
   * Schedule one note. `when` is on the AudioContext clock.
   *
   * Three partials with amplitudes shaped by `brightness`, an exponential
   * decay, and a lowpass that tracks brightness — enough to read as a piano
   * without a sample library.
   */
  play(event: PlayEvent, when: number, opts: SynthOptions): void {
    const ctx = this.ctx;
    const attack = Math.max(0.001, opts.attack);
    const bodyEnd = when + event.duration;
    const release = Math.max(0.05, opts.release);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, when);
    amp.gain.linearRampToValueAtTime(event.gain, when + attack);
    // Piano-like decay while the key is held, then a release tail.
    amp.gain.exponentialRampToValueAtTime(
      Math.max(0.0005, event.gain * 0.35),
      Math.max(when + attack + 0.01, bodyEnd),
    );
    amp.gain.exponentialRampToValueAtTime(0.0001, bodyEnd + release);

    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 600 + event.brightness * 6200 + event.frequency * 1.5;
    tone.Q.value = 0.6;

    const partials: [number, number, OscillatorType][] = [
      [1, 1, 'triangle'],
      [2, 0.18 + event.brightness * 0.5, 'sine'],
      [3, 0.06 + event.brightness * 0.32, 'sawtooth'],
    ];

    const oscs: OscillatorNode[] = [];
    for (const [mult, level, type] of partials) {
      const freq = event.frequency * mult;
      if (freq > ctx.sampleRate / 2.2) continue;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = level / (1 + mult * 0.4);
      osc.connect(g);
      g.connect(tone);
      osc.start(when);
      osc.stop(bodyEnd + release + 0.05);
      oscs.push(osc);
    }

    tone.connect(amp);
    amp.connect(this.out);

    // A touch of hammer noise on the attack gives the onset definition.
    if (event.gain > 0.05) {
      const noiseLen = Math.max(1, Math.floor(ctx.sampleRate * 0.012));
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        nd[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuf;
      const ng = ctx.createGain();
      ng.gain.value = event.gain * 0.18 * (0.4 + event.brightness);
      const nf = ctx.createBiquadFilter();
      nf.type = 'bandpass';
      nf.frequency.value = Math.min(6000, event.frequency * 4);
      noise.connect(nf);
      nf.connect(ng);
      ng.connect(this.out);
      noise.start(when);
    }
  }
}
