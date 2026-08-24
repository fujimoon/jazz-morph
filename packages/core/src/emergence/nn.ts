/**
 * A small MLP written by hand (no tensor library) so it runs in the renderer
 * with zero install cost. Two heads:
 *
 *   - policy: softmax over mutation actions, trained with REINFORCE
 *   - value:  scalar baseline, trained by regression on the observed return
 *
 * Small enough to train live at ~50 steps/second while the UI draws it.
 */

import type { Rng } from '../genome/rng';

export interface LayerSnapshot {
  weights: number[][];
  activations: number[];
}

function zeros(n: number): Float64Array {
  return new Float64Array(n);
}

function randomMatrix(rows: number, cols: number, rng: Rng, scale: number): Float64Array {
  const m = new Float64Array(rows * cols);
  for (let i = 0; i < m.length; i++) m[i] = rng.normal() * scale;
  return m;
}

export interface PolicyNetOptions {
  inputSize: number;
  hiddenSize: number;
  actionCount: number;
  learningRate?: number;
  entropyBonus?: number;
}

export class PolicyNet {
  readonly inputSize: number;
  readonly hiddenSize: number;
  readonly actionCount: number;
  learningRate: number;
  entropyBonus: number;

  private w1: Float64Array;
  private b1: Float64Array;
  private w2: Float64Array; // policy head
  private b2: Float64Array;
  private w3: Float64Array; // value head
  private b3: Float64Array;

  // Cached forward pass, reused by `learn`.
  private lastInput = zeros(0);
  private lastHidden = zeros(0);
  private lastLogits = zeros(0);
  private lastProbs = zeros(0);
  private lastValue = 0;

  constructor(opts: PolicyNetOptions, rng: Rng) {
    this.inputSize = opts.inputSize;
    this.hiddenSize = opts.hiddenSize;
    this.actionCount = opts.actionCount;
    this.learningRate = opts.learningRate ?? 0.02;
    this.entropyBonus = opts.entropyBonus ?? 0.01;

    const s1 = Math.sqrt(2 / opts.inputSize);
    const s2 = Math.sqrt(1 / opts.hiddenSize);
    this.w1 = randomMatrix(opts.hiddenSize, opts.inputSize, rng, s1);
    this.b1 = zeros(opts.hiddenSize);
    this.w2 = randomMatrix(opts.actionCount, opts.hiddenSize, rng, s2);
    this.b2 = zeros(opts.actionCount);
    this.w3 = randomMatrix(1, opts.hiddenSize, rng, s2);
    this.b3 = zeros(1);
  }

  forward(input: number[] | Float64Array): { probs: Float64Array; value: number } {
    const x = input instanceof Float64Array ? input : Float64Array.from(input);
    const hidden = zeros(this.hiddenSize);
    for (let h = 0; h < this.hiddenSize; h++) {
      let sum = this.b1[h];
      const row = h * this.inputSize;
      for (let i = 0; i < this.inputSize; i++) sum += this.w1[row + i] * x[i];
      hidden[h] = Math.tanh(sum);
    }

    const logits = zeros(this.actionCount);
    let max = -Infinity;
    for (let a = 0; a < this.actionCount; a++) {
      let sum = this.b2[a];
      const row = a * this.hiddenSize;
      for (let h = 0; h < this.hiddenSize; h++) sum += this.w2[row + h] * hidden[h];
      logits[a] = sum;
      if (sum > max) max = sum;
    }
    const probs = zeros(this.actionCount);
    let total = 0;
    for (let a = 0; a < this.actionCount; a++) {
      probs[a] = Math.exp(logits[a] - max);
      total += probs[a];
    }
    for (let a = 0; a < this.actionCount; a++) probs[a] /= total || 1;

    let value = this.b3[0];
    for (let h = 0; h < this.hiddenSize; h++) value += this.w3[h] * hidden[h];

    this.lastInput = x;
    this.lastHidden = hidden;
    this.lastLogits = logits;
    this.lastProbs = probs;
    this.lastValue = value;

    return { probs, value };
  }

  sample(probs: Float64Array, rng: Rng): number {
    let r = rng.next();
    for (let a = 0; a < probs.length; a++) {
      r -= probs[a];
      if (r <= 0) return a;
    }
    return probs.length - 1;
  }

  /**
   * One REINFORCE-with-baseline update for the cached forward pass.
   * Returns the TD error, which the UI plots as "how surprised the critic was".
   */
  learn(action: number, reward: number): number {
    const advantage = reward - this.lastValue;
    const lr = this.learningRate;

    // --- policy gradient on the logits ---
    const dLogits = zeros(this.actionCount);
    for (let a = 0; a < this.actionCount; a++) {
      const indicator = a === action ? 1 : 0;
      dLogits[a] = advantage * (indicator - this.lastProbs[a]);
      // Entropy bonus keeps it exploring instead of collapsing on one gene.
      const p = Math.max(1e-8, this.lastProbs[a]);
      dLogits[a] += this.entropyBonus * (-Math.log(p) - 1) * this.lastProbs[a];
    }

    const dHidden = zeros(this.hiddenSize);
    for (let a = 0; a < this.actionCount; a++) {
      const row = a * this.hiddenSize;
      const g = dLogits[a];
      if (g === 0) continue;
      for (let h = 0; h < this.hiddenSize; h++) {
        dHidden[h] += g * this.w2[row + h];
        this.w2[row + h] += lr * g * this.lastHidden[h];
      }
      this.b2[a] += lr * g;
    }

    // --- value regression ---
    const dValue = advantage;
    for (let h = 0; h < this.hiddenSize; h++) {
      dHidden[h] += dValue * this.w3[h] * 0.5;
      this.w3[h] += lr * dValue * this.lastHidden[h];
    }
    this.b3[0] += lr * dValue;

    // --- backprop through tanh ---
    for (let h = 0; h < this.hiddenSize; h++) {
      const grad = dHidden[h] * (1 - this.lastHidden[h] * this.lastHidden[h]);
      if (grad === 0) continue;
      const row = h * this.inputSize;
      for (let i = 0; i < this.inputSize; i++) {
        this.w1[row + i] += lr * grad * this.lastInput[i];
      }
      this.b1[h] += lr * grad;
    }

    void this.lastLogits;
    return advantage;
  }

  /** Weights and activations for the network view in the UI. */
  snapshot(): { hidden: number[]; probs: number[]; value: number; w1: number[]; w2: number[] } {
    return {
      hidden: Array.from(this.lastHidden),
      probs: Array.from(this.lastProbs),
      value: this.lastValue,
      w1: Array.from(this.w1),
      w2: Array.from(this.w2),
    };
  }

  serialize(): number[] {
    return [
      ...Array.from(this.w1),
      ...Array.from(this.b1),
      ...Array.from(this.w2),
      ...Array.from(this.b2),
      ...Array.from(this.w3),
      ...Array.from(this.b3),
    ];
  }

  load(flat: number[]): void {
    let o = 0;
    const take = (target: Float64Array) => {
      for (let i = 0; i < target.length; i++) target[i] = flat[o++] ?? target[i];
    };
    take(this.w1);
    take(this.b1);
    take(this.w2);
    take(this.b2);
    take(this.w3);
    take(this.b3);
  }
}
