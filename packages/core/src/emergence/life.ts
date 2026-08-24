/**
 * Cellular automata as the source of emergent variation.
 *
 * The grid is not decoration: each column maps to a gene and each cell to a
 * (note, parameter) site. Cells that *change* between generations are the
 * mutation proposals handed to the RL policy, so the structure of the CA — its
 * gliders, blinkers and still lifes — shapes which parts of the piece move and
 * which stay put.
 */

import type { Rng } from '../genome/rng';

export type LifeRule = 'life' | 'highlife' | 'dayAndNight' | 'seeds' | 'maze' | 'coral';

export interface RuleDef {
  label: string;
  /** Neighbour counts that keep a live cell alive. */
  survive: number[];
  /** Neighbour counts that bring a dead cell to life. */
  born: number[];
  description: string;
}

export const RULES: Record<LifeRule, RuleDef> = {
  life: {
    label: "Conway's Life (B3/S23)",
    survive: [2, 3],
    born: [3],
    description: '定番。グライダーや振動子が安定して現れる',
  },
  highlife: {
    label: 'HighLife (B36/S23)',
    survive: [2, 3],
    born: [3, 6],
    description: '自己複製子を持つ。変化が活発',
  },
  dayAndNight: {
    label: 'Day & Night (B3678/S34678)',
    survive: [3, 4, 6, 7, 8],
    born: [3, 6, 7, 8],
    description: '明暗が対称。塊状の構造が育つ',
  },
  seeds: {
    label: 'Seeds (B2/S)',
    survive: [],
    born: [2],
    description: '全細胞が毎世代死ぬ。爆発的で不安定',
  },
  maze: {
    label: 'Maze (B3/S12345)',
    survive: [1, 2, 3, 4, 5],
    born: [3],
    description: '迷路状に成長し続ける。持続的な変化',
  },
  coral: {
    label: 'Coral (B3/S45678)',
    survive: [4, 5, 6, 7, 8],
    born: [3],
    description: 'ゆっくり縁が育つ。穏やかな変異',
  },
};

export class LifeGrid {
  readonly width: number;
  readonly height: number;
  cells: Uint8Array;
  /** Cells that flipped in the last step. Same layout as `cells`. */
  changed: Uint8Array;
  rule: LifeRule;
  generation = 0;

  constructor(width = 48, height = 24, rule: LifeRule = 'life') {
    this.width = width;
    this.height = height;
    this.rule = rule;
    this.cells = new Uint8Array(width * height);
    this.changed = new Uint8Array(width * height);
  }

  index(x: number, y: number): number {
    return y * this.width + x;
  }

  randomize(density: number, rng: Rng): void {
    for (let i = 0; i < this.cells.length; i++) {
      this.cells[i] = rng.next() < density ? 1 : 0;
    }
    this.changed.fill(0);
    this.generation = 0;
  }

  clear(): void {
    this.cells.fill(0);
    this.changed.fill(0);
    this.generation = 0;
  }

  toggle(x: number, y: number): void {
    const i = this.index(x, y);
    this.cells[i] = this.cells[i] ? 0 : 1;
  }

  /** Neighbour count on a torus, so patterns never hit a wall. */
  private neighbours(x: number, y: number): number {
    const { width: w, height: h, cells } = this;
    let count = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = (x + dx + w) % w;
        const ny = (y + dy + h) % h;
        count += cells[ny * w + nx];
      }
    }
    return count;
  }

  step(): void {
    const def = RULES[this.rule];
    const next = new Uint8Array(this.cells.length);
    this.changed.fill(0);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const i = this.index(x, y);
        const n = this.neighbours(x, y);
        const alive = this.cells[i] === 1;
        const survives = alive ? def.survive.includes(n) : def.born.includes(n);
        next[i] = survives ? 1 : 0;
        if (next[i] !== this.cells[i]) this.changed[i] = 1;
      }
    }
    this.cells = next;
    this.generation += 1;
  }

  population(): number {
    let n = 0;
    for (const c of this.cells) n += c;
    return n;
  }

  activity(): number {
    let n = 0;
    for (const c of this.changed) n += c;
    return n / this.cells.length;
  }

  /** Per-column live fraction. Used to weight each gene's mutation. */
  columnDensity(): Float32Array {
    const out = new Float32Array(this.width);
    for (let x = 0; x < this.width; x++) {
      let sum = 0;
      for (let y = 0; y < this.height; y++) sum += this.cells[this.index(x, y)];
      out[x] = sum / this.height;
    }
    return out;
  }

  /** Coordinates of cells that flipped this generation. */
  changedCells(): { x: number; y: number; alive: boolean }[] {
    const out: { x: number; y: number; alive: boolean }[] = [];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const i = this.index(x, y);
        if (this.changed[i]) out.push({ x, y, alive: this.cells[i] === 1 });
      }
    }
    return out;
  }

  snapshot(): Uint8Array {
    return Uint8Array.from(this.cells);
  }

  /**
   * Seed well-known patterns plus a thin layer of noise.
   *
   * The noise matters: a handful of gliders on an empty torus settles into
   * still lifes within a couple of hundred generations, and a static board
   * stops proposing mutations at all. The noise keeps collisions happening.
   */
  seedPatterns(rng: Rng, noiseDensity = 0.075): void {
    this.clear();
    const glider = [
      [1, 0],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ];
    const blinker = [
      [0, 0],
      [1, 0],
      [2, 0],
    ];
    const block = [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const rPentomino = [
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [1, 2],
    ];
    const shapes = [glider, blinker, block, rPentomino];
    const plants = 12 + Math.floor(rng.next() * 8);
    for (let p = 0; p < plants; p++) {
      const shape = rng.pick(shapes);
      const ox = rng.int(0, this.width - 1);
      const oy = rng.int(0, this.height - 1);
      for (const [dx, dy] of shape) {
        const x = (ox + dx) % this.width;
        const y = (oy + dy) % this.height;
        this.cells[this.index(x, y)] = 1;
      }
    }
    for (let i = 0; i < this.cells.length; i++) {
      if (rng.next() < noiseDensity) this.cells[i] = 1;
    }
  }
}
