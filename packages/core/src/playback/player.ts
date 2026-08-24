/**
 * Transport for score playback.
 *
 * Notes are scheduled ahead of the audio clock in a lookahead window, while a
 * separate rAF tick reports which pitches are sounding *right now* — that is
 * what lights up the piano keyboard and moves the score cursor.
 */

import type { PlayEvent } from '../genome/performanceGenome';
import { Synth, type SynthOptions } from './synth';

export interface PlayerCallbacks {
  onActiveNotes?: (pitches: number[], timeSeconds: number, beat: number) => void;
  onEnded?: () => void;
}

const LOOKAHEAD = 0.22; // seconds scheduled ahead of the audio clock

export class Player {
  private ctx: AudioContext;
  private synth: Synth;
  private events: PlayEvent[] = [];
  private nextIndex = 0;
  private startedAt = 0;
  private offset = 0;
  private raf: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private opts: SynthOptions = { attack: 0.006, release: 0.5, reverb: 0.3 };
  private callbacks: PlayerCallbacks = {};

  playing = false;
  duration = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.synth = new Synth(ctx);
  }

  setCallbacks(cb: PlayerCallbacks): void {
    this.callbacks = cb;
  }

  setSynthOptions(opts: SynthOptions): void {
    this.opts = opts;
    this.synth.setReverb(opts.reverb);
  }

  /** Replace the queue. Keeps the playhead where it was so edits stay live. */
  load(events: PlayEvent[]): void {
    this.events = events;
    this.duration = events.reduce((acc, e) => Math.max(acc, e.time + e.duration), 0) + 0.4;
    if (this.playing) {
      const now = this.position();
      this.offset = now;
      this.startedAt = this.ctx.currentTime;
      this.nextIndex = this.events.findIndex((e) => e.time >= now);
      if (this.nextIndex < 0) this.nextIndex = this.events.length;
    } else {
      this.nextIndex = this.events.findIndex((e) => e.time >= this.offset);
      if (this.nextIndex < 0) this.nextIndex = this.events.length;
    }
  }

  position(): number {
    if (!this.playing) return this.offset;
    return this.offset + (this.ctx.currentTime - this.startedAt);
  }

  async play(): Promise<void> {
    if (this.playing) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.offset >= this.duration) this.offset = 0;
    this.startedAt = this.ctx.currentTime;
    this.nextIndex = this.events.findIndex((e) => e.time >= this.offset);
    if (this.nextIndex < 0) this.nextIndex = this.events.length;
    this.playing = true;
    this.timer = setInterval(() => this.schedule(), 40);
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    this.offset = this.position();
    this.playing = false;
    this.stopLoops();
    this.callbacks.onActiveNotes?.([], this.offset, this.beatAt(this.offset));
  }

  stop(): void {
    this.playing = false;
    this.offset = 0;
    this.nextIndex = 0;
    this.stopLoops();
    this.callbacks.onActiveNotes?.([], 0, 0);
  }

  seek(seconds: number): void {
    const t = Math.max(0, Math.min(this.duration, seconds));
    this.offset = t;
    if (this.playing) this.startedAt = this.ctx.currentTime;
    this.nextIndex = this.events.findIndex((e) => e.time >= t);
    if (this.nextIndex < 0) this.nextIndex = this.events.length;
  }

  private stopLoops(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.raf !== null) {
      cancelAnimationFrame(this.raf);
      this.raf = null;
    }
  }

  private schedule(): void {
    if (!this.playing) return;
    const now = this.position();
    const horizon = now + LOOKAHEAD;
    while (this.nextIndex < this.events.length && this.events[this.nextIndex].time <= horizon) {
      const event = this.events[this.nextIndex];
      const when = this.ctx.currentTime + Math.max(0, event.time - now);
      this.synth.play(event, when, this.opts);
      this.nextIndex += 1;
    }
    if (now >= this.duration) {
      this.playing = false;
      this.offset = 0;
      this.nextIndex = 0;
      this.stopLoops();
      this.callbacks.onActiveNotes?.([], 0, 0);
      this.callbacks.onEnded?.();
    }
  }

  private beatAt(seconds: number): number {
    // Derived from the events themselves, so it follows rubato and swing.
    let best = 0;
    for (const e of this.events) {
      if (e.time <= seconds) best = e.beat;
      else break;
    }
    return best;
  }

  private tick = (): void => {
    if (!this.playing) return;
    const now = this.position();
    const active: number[] = [];
    for (const e of this.events) {
      if (e.time > now) break;
      if (e.time <= now && now < e.time + e.duration) active.push(e.pitch);
    }
    this.callbacks.onActiveNotes?.(active, now, this.beatAt(now));
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.stopLoops();
  }
}
