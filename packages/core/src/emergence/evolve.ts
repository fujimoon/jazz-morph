/**
 * The emergence engine.
 *
 * Loop, once per generation:
 *   1. advance the cellular automaton
 *   2. observe: critic scores of the current music + CA statistics
 *   3. the policy network picks a mutation action (softmax sample)
 *   4. the CA decides *where* and *how strongly* that mutation lands
 *   5. re-render, re-score, accept or reject (annealed hill climb)
 *   6. REINFORCE update on the reward the action actually produced
 *
 * The CA supplies open-ended novelty; the network learns which mutations tend
 * to pay off, which is what stops the search from drifting into noise.
 */

import type { Score } from '../score/model';
import { mulberry32, type Rng } from '../genome/rng';
import {
  PERFORMANCE_GENES,
  type PerformanceGenome,
  performScore,
} from '../genome/performanceGenome';
import {
  SCORE_GENES,
  applyScoreGenome,
  clampGene,
  type ScoreGenome,
} from '../genome/scoreGenome';
import { LifeGrid, type LifeRule } from './life';
import { PolicyNet } from './nn';
import {
  type CriticScore,
  type CriticWeights,
  criticFeatures,
  defaultWeights,
  evaluate,
} from './critic';

export type EvolveTarget = 'score' | 'performance' | 'both';

/** How far back to look for a repeated board state. Catches periods 1..48. */
const CYCLE_WINDOW = 48;

export interface EvolutionConfig {
  rule: LifeRule;
  /** 0..1, scales every gene nudge. */
  mutationScale: number;
  learningRate: number;
  target: EvolveTarget;
  weights: CriticWeights;
  /** Tolerance for accepting a slightly worse candidate. 0 = strict hill climb. */
  exploration: number;
  seed: number;
}

export function defaultEvolutionConfig(): EvolutionConfig {
  return {
    rule: 'life',
    mutationScale: 0.12,
    learningRate: 0.03,
    target: 'both',
    weights: { ...defaultWeights },
    // Typical per-step reward deltas are ~1e-3, so a large tolerance turns the
    // hill climb into a random walk that drifts downhill. Keep it just wide
    // enough to cross small plateaus.
    exploration: 0.002,
    seed: 20240824,
  };
}

interface Action {
  label: string;
  kind: 'scoreGene' | 'perfGene' | 'matrixPitch' | 'matrixRhythm' | 'matrixVelocity';
  geneKey?: string;
  direction: 1 | -1;
  /** Column of the CA grid that modulates this action's magnitude. */
  column: number;
}

export interface StepRecord {
  generation: number;
  actionLabel: string;
  reward: number;
  bestReward: number;
  valueEstimate: number;
  advantage: number;
  accepted: boolean;
  parts: CriticScore['parts'];
  performanceScore: number;
  lifePopulation: number;
  lifeActivity: number;
}

/**
 * Quality of a *reading* of the score. Independent of which notes are written,
 * so performance genes get a gradient of their own.
 */
function evaluatePerformance(score: Score, perf: PerformanceGenome): number {
  const events = performScore(score, perf);
  if (events.length < 2) return 0;

  // 1. Order preservation: a performance that reorders the notated sequence is
  //    not an interpretation, it is a mistake.
  let inversions = 0;
  let comparisons = 0;
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1];
    const b = events[i];
    if (Math.abs(a.beat - b.beat) > 1e-6) {
      comparisons++;
      if (a.beat > b.beat) inversions++;
    }
  }
  const order = comparisons === 0 ? 1 : 1 - inversions / comparisons;

  // 2. Groove consistency: the same metric position should be displaced the
  //    same way every bar, otherwise it reads as sloppiness rather than feel.
  const beatsPerBar = score.timeSignature[0];
  const secPerBeat = 60 / Math.max(20, score.bpm * (perf.tempoScale || 1));
  const buckets = new Map<number, number[]>();
  for (const e of events) {
    const pos = Math.round((((e.beat % beatsPerBar) + beatsPerBar) % beatsPerBar) * 4) / 4;
    const offset = e.time / secPerBeat - e.beat;
    const arr = buckets.get(pos);
    if (arr) arr.push(offset);
    else buckets.set(pos, [offset]);
  }
  let devSum = 0;
  let devCount = 0;
  for (const arr of buckets.values()) {
    if (arr.length < 2) continue;
    const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
    const variance = arr.reduce((a, b) => a + (b - mean) * (b - mean), 0) / arr.length;
    devSum += Math.sqrt(variance);
    devCount++;
  }
  const groove = devCount === 0 ? 0.6 : Math.max(0, 1 - (devSum / devCount) / 0.25);

  // 3. Dynamic life: a flat performance and a wildly uneven one are both bad.
  const gains = events.map((e) => e.gain);
  const gMean = gains.reduce((a, b) => a + b, 0) / gains.length;
  const gStd = Math.sqrt(
    gains.reduce((a, b) => a + (b - gMean) * (b - gMean), 0) / gains.length,
  );
  const dynamics = Math.max(0, Math.min(1, Math.exp(-Math.pow(gStd - 0.055, 2) / 0.0022)));

  // 4. Legato sanity: some overlap is musical, total blur is not.
  let overlap = 0;
  for (let i = 1; i < events.length; i++) {
    const gap = events[i].time - (events[i - 1].time + events[i - 1].duration);
    if (gap < 0) overlap++;
  }
  const legato = 1 - Math.abs(overlap / events.length - 0.35);

  return Math.max(0, Math.min(1, order * 0.3 + groove * 0.3 + dynamics * 0.2 + legato * 0.2));
}

export class EvolutionEngine {
  readonly grid: LifeGrid;
  readonly net: PolicyNet;
  config: EvolutionConfig;

  /** The untouched transcription every candidate is judged against. */
  readonly reference: Score;

  genome: ScoreGenome;
  performance: PerformanceGenome;
  score: Score;

  best: { genome: ScoreGenome; performance: PerformanceGenome; reward: number };
  history: StepRecord[] = [];
  generation = 0;

  private actions: Action[];
  private rng: Rng;
  /** Consecutive generations whose board state we had already seen. */
  private stagnantSteps = 0;
  /** Board hash -> generation it was last seen, for cycle detection. */
  private boardHistory = new Map<number, number>();
  private currentReward: number;
  private currentCritic: CriticScore;
  private currentPerfScore: number;

  constructor(
    reference: Score,
    genome: ScoreGenome,
    performance: PerformanceGenome,
    config: EvolutionConfig = defaultEvolutionConfig(),
  ) {
    this.reference = reference;
    this.genome = structuredClone(genome);
    this.performance = { ...performance };
    this.config = config;
    this.rng = mulberry32(config.seed);

    this.grid = new LifeGrid(48, 24, config.rule);
    this.grid.seedPatterns(this.rng);

    this.actions = this.buildActions(config.target);
    this.net = new PolicyNet(
      {
        inputSize: 9 + 6,
        hiddenSize: 28,
        actionCount: this.actions.length,
        learningRate: config.learningRate,
      },
      this.rng,
    );

    this.score = applyScoreGenome(this.genome);
    this.currentCritic = evaluate(this.score, this.reference, config.weights);
    this.currentPerfScore = evaluatePerformance(this.score, this.performance);
    this.currentReward = this.blend(this.currentCritic.total, this.currentPerfScore);
    this.best = {
      genome: structuredClone(this.genome),
      performance: { ...this.performance },
      reward: this.currentReward,
    };
  }

  private blend(scoreReward: number, perfReward: number): number {
    switch (this.config.target) {
      case 'score':
        return scoreReward;
      case 'performance':
        return perfReward * 0.7 + scoreReward * 0.3;
      default:
        return scoreReward * 0.62 + perfReward * 0.38;
    }
  }

  private buildActions(target: EvolveTarget): Action[] {
    const actions: Action[] = [];
    let column = 0;
    const nextColumn = () => {
      const c = column % this.gridWidth();
      column += 1;
      return c;
    };

    if (target !== 'performance') {
      for (const gene of SCORE_GENES) {
        if (gene.key === 'seed') continue;
        for (const direction of [1, -1] as const) {
          actions.push({
            label: `score.${gene.key} ${direction > 0 ? '+' : '-'}`,
            kind: 'scoreGene',
            geneKey: gene.key,
            direction,
            column: nextColumn(),
          });
        }
      }
      for (const kind of ['matrixPitch', 'matrixRhythm', 'matrixVelocity'] as const) {
        for (const direction of [1, -1] as const) {
          actions.push({
            label: `${kind} ${direction > 0 ? '+' : '-'}`,
            kind,
            direction,
            column: nextColumn(),
          });
        }
      }
    }
    if (target !== 'score') {
      for (const gene of PERFORMANCE_GENES) {
        if (gene.key === 'seed') continue;
        for (const direction of [1, -1] as const) {
          actions.push({
            label: `perf.${gene.key} ${direction > 0 ? '+' : '-'}`,
            kind: 'perfGene',
            geneKey: gene.key,
            direction,
            column: nextColumn(),
          });
        }
      }
    }
    return actions;
  }

  private gridWidth(): number {
    return 48;
  }

  /** FNV-1a over the live cells. Cheap enough to run every generation. */
  private hashBoard(): number {
    let h = 0x811c9dc5;
    const cells = this.grid.cells;
    for (let i = 0; i < cells.length; i++) {
      h ^= cells[i] ? i + 1 : 0;
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  private pruneBoardHistory(): void {
    const cutoff = this.generation - CYCLE_WINDOW;
    for (const [hash, gen] of this.boardHistory) {
      if (gen < cutoff) this.boardHistory.delete(hash);
    }
  }

  private reseedBoard(): void {
    this.grid.seedPatterns(this.rng);
    this.boardHistory.clear();
    this.stagnantSteps = 0;
  }

  /** Observation: critic breakdown + CA state + where we are versus the best. */
  private observe(): number[] {
    return [
      ...criticFeatures(this.currentCritic),
      this.currentPerfScore,
      this.grid.population() / this.grid.cells.length,
      this.grid.activity(),
      Math.min(1, this.generation / 500),
      this.currentReward,
      this.best.reward - this.currentReward,
    ];
  }

  private applyAction(
    action: Action,
    genome: ScoreGenome,
    performance: PerformanceGenome,
  ): void {
    const density = this.grid.columnDensity();
    // A quiet column produces a small nudge; a busy one a large one. The floor
    // is deliberate: a sparse board should still move genes, just gently, or
    // the search stalls entirely whenever the automaton thins out.
    const caWeight = 0.55 + density[action.column % density.length] * 1.45;
    const scale = this.config.mutationScale * caWeight;

    if (action.kind === 'scoreGene' && action.geneKey) {
      const spec = SCORE_GENES.find((s) => s.key === action.geneKey)!;
      const span = spec.max - spec.min;
      const next = genome.globals[spec.key] + action.direction * span * scale * 0.15;
      genome.globals[spec.key] = clampGene(spec.key, next);
      return;
    }

    if (action.kind === 'perfGene' && action.geneKey) {
      const spec = PERFORMANCE_GENES.find((s) => s.key === action.geneKey)!;
      const span = spec.max - spec.min;
      let next = performance[spec.key] + action.direction * span * scale * 0.15;
      next = Math.max(spec.min, Math.min(spec.max, next));
      performance[spec.key] = spec.integer ? Math.round(next) : next;
      return;
    }

    // Matrix mutations: the cells that flipped this generation choose the notes.
    const sites = this.grid.changedCells();
    if (sites.length === 0 || genome.matrix.length === 0) return;
    const rows = genome.matrix.length;
    const col = action.kind === 'matrixPitch' ? 0 : action.kind === 'matrixRhythm' ? 1 : 3;
    const limit = Math.min(sites.length, Math.max(1, Math.round(rows * 0.12)));

    for (let i = 0; i < limit; i++) {
      const site = sites[i];
      const row = (site.y * this.grid.width + site.x) % rows;
      const sign = site.alive ? action.direction : -action.direction;
      const cell = genome.matrix[row];
      if (col === 0) {
        cell[0] = Math.max(21, Math.min(108, cell[0] + sign * (this.rng.next() < 0.7 ? 1 : 2)));
      } else if (col === 1) {
        const grid = genome.globals.grid || 0.25;
        cell[1] = Math.max(0, cell[1] + sign * grid);
      } else {
        cell[3] = Math.max(0.05, Math.min(1, cell[3] + sign * 0.08));
      }
    }
  }

  /** Advance one generation. Returns what happened, for the UI to plot. */
  step(): StepRecord {
    this.grid.step();

    // Reseed on death *or* on a cycle. The cycle is the one that actually
    // bites: Conway's Life settles into still lifes and blinkers within a few
    // hundred generations. A blinker field still reports plenty of "activity"
    // — the same 24 cells flipping forever — so an activity threshold misses
    // it, while the mutation sites it proposes never change. Hashing the board
    // and looking for a revisited state catches every short period at once.
    if (this.grid.population() < 8) {
      this.reseedBoard();
    } else {
      const hash = this.hashBoard();
      const seenAt = this.boardHistory.get(hash);
      const cyclic = seenAt !== undefined && this.generation - seenAt <= CYCLE_WINDOW;
      this.boardHistory.set(hash, this.generation);
      if (this.boardHistory.size > CYCLE_WINDOW * 4) this.pruneBoardHistory();

      this.stagnantSteps = cyclic ? this.stagnantSteps + 1 : 0;
      if (this.stagnantSteps >= 8) this.reseedBoard();
    }

    const observation = this.observe();
    const { probs, value } = this.net.forward(observation);
    const actionIndex = this.net.sample(probs, this.rng);
    const action = this.actions[actionIndex];

    const candidateGenome = structuredClone(this.genome);
    const candidatePerf = { ...this.performance };
    this.applyAction(action, candidateGenome, candidatePerf);

    const candidateScore = applyScoreGenome(candidateGenome);
    const critic = evaluate(candidateScore, this.reference, this.config.weights);
    const perfScore = evaluatePerformance(candidateScore, candidatePerf);
    const reward = this.blend(critic.total, perfScore);

    const accepted = reward >= this.currentReward - this.config.exploration;
    if (accepted) {
      this.genome = candidateGenome;
      this.performance = candidatePerf;
      this.score = candidateScore;
      this.currentCritic = critic;
      this.currentPerfScore = perfScore;
      this.currentReward = reward;
    }
    if (reward > this.best.reward) {
      this.best = {
        genome: structuredClone(candidateGenome),
        performance: { ...candidatePerf },
        reward,
      };
    }

    // Centre the learning signal on the current level so the policy learns
    // "did this action improve things", not "is this piece good".
    const advantage = this.net.learn(actionIndex, reward);

    this.generation += 1;
    const record: StepRecord = {
      generation: this.generation,
      actionLabel: action.label,
      reward,
      bestReward: this.best.reward,
      valueEstimate: value,
      advantage,
      accepted,
      parts: critic.parts,
      performanceScore: perfScore,
      lifePopulation: this.grid.population(),
      lifeActivity: this.grid.activity(),
    };
    this.history.push(record);
    if (this.history.length > 600) this.history.shift();
    return record;
  }

  run(generations: number): StepRecord[] {
    const out: StepRecord[] = [];
    for (let i = 0; i < generations; i++) out.push(this.step());
    return out;
  }

  /** Adopt the best-scoring variation found so far. */
  adoptBest(): void {
    this.genome = structuredClone(this.best.genome);
    this.performance = { ...this.best.performance };
    this.score = applyScoreGenome(this.genome);
    this.currentCritic = evaluate(this.score, this.reference, this.config.weights);
    this.currentPerfScore = evaluatePerformance(this.score, this.performance);
    this.currentReward = this.blend(this.currentCritic.total, this.currentPerfScore);
  }

  setRule(rule: LifeRule): void {
    this.config.rule = rule;
    this.grid.rule = rule;
  }

  actionLabels(): string[] {
    return this.actions.map((a) => a.label);
  }

  currentCriticScore(): CriticScore {
    return this.currentCritic;
  }
}

export { evaluatePerformance };
