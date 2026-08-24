/**
 * The single application store, shared verbatim by the web and desktop apps.
 *
 * Heavy objects that must not trigger re-renders (the AudioContext, the
 * transport, the running evolution engine) live in module scope; everything the
 * UI draws lives in the zustand state.
 */

import { create } from 'zustand';
import {
  type AudioEdit,
  type CriticScore,
  type EvolutionConfig,
  EvolutionEngine,
  type LifeRule,
  type PerformanceGenome,
  type PlayEvent,
  Player,
  type Score,
  type ScoreGenome,
  type StepRecord,
  applyScoreGenome,
  audioContext,
  clampGene,
  decodeAudioFile,
  defaultAudioEdit,
  defaultEvolutionConfig,
  defaultPerformanceGenome,
  encodeMp3FromAudioBuffer,
  encodeWavFromAudioBuffer,
  ensureRunning,
  evaluate,
  performScore,
  renderEdit,
  scorePdfBytes,
  scoreToGenome,
  toMono,
  transcribe,
  waveformPeaks,
  PERFORMANCE_GENES,
  SCORE_GENES,
} from '@jazz-morph/core';
import { type PlatformBridge, detectBridge } from '../platform';

let player: Player | null = null;
let engine: EvolutionEngine | null = null;
let evoTimer: ReturnType<typeof setInterval> | null = null;
let previewSource: AudioBufferSourceNode | null = null;

function transport(): Player {
  if (!player) {
    player = new Player(audioContext());
    player.setCallbacks({
      onActiveNotes: (pitches, time, beat) => {
        useStore.setState({ activePitches: pitches, positionSec: time, currentBeat: beat });
      },
      onEnded: () => useStore.setState({ playing: false, activePitches: [] }),
    });
  }
  return player;
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

export interface Toast {
  kind: 'info' | 'error' | 'success';
  message: string;
  at: number;
}

export interface AppState {
  bridge: PlatformBridge;
  toast: Toast | null;

  // ---- audio ----
  fileName: string | null
  sourceBuffer: AudioBuffer | null;
  editedBuffer: AudioBuffer | null;
  peaks: Float32Array | null;
  editedPeaks: Float32Array | null;
  audioEdit: AudioEdit;
  audioRendering: boolean;
  audioRenderStage: string;
  audioPreviewing: 'none' | 'source' | 'edited';

  // ---- transcription ----
  transcribing: boolean;
  transcribeStage: string;
  transcribeProgress: number;
  reference: Score | null;
  onsetTimes: number[];
  detectedBpm: number;

  // ---- genomes ----
  genome: ScoreGenome | null;
  performance: PerformanceGenome;
  score: Score | null;
  events: PlayEvent[];
  critic: CriticScore | null;

  // ---- playback ----
  playing: boolean;
  activePitches: number[];
  positionSec: number;
  currentBeat: number;
  durationSec: number;

  // ---- emergence ----
  evoConfig: EvolutionConfig;
  evoRunning: boolean;
  evoGeneration: number;
  history: StepRecord[];
  lifeCells: Uint8Array | null;
  lifeWidth: number;
  lifeHeight: number;
  actionLabels: string[];
  actionProbs: number[];
  hiddenActivations: number[];
  bestReward: number;
  lastAction: string;

  // ---- actions ----
  notify(kind: Toast['kind'], message: string): void;
  loadArrayBuffer(data: ArrayBuffer, name: string): Promise<void>;
  loadFile(file: File): Promise<void>;
  loadSample(fileName: string): Promise<void>;
  setAudioEdit(patch: Partial<AudioEdit>): void;
  resetAudioEdit(): void;
  renderAudio(): Promise<void>;
  previewAudio(which: 'source' | 'edited'): Promise<void>;
  stopPreview(): void;
  exportAudio(format: 'mp3' | 'wav'): Promise<void>;

  runTranscription(): Promise<void>;

  setGene(key: string, value: number): void;
  setPerfGene(key: string, value: number): void;
  setMatrixCell(row: number, col: number, value: number): void;
  randomizeSeed(which: 'score' | 'performance'): void;
  rebuild(): void;
  resetGenomes(): void;

  play(): Promise<void>;
  pause(): void;
  stopPlayback(): void;
  seek(seconds: number): void;

  exportPdf(): Promise<void>;
  exportGenome(): Promise<void>;
  importGenome(json: string): void;

  ensureEngine(): EvolutionEngine | null;
  setEvoConfig(patch: Partial<EvolutionConfig>): void;
  setLifeRule(rule: LifeRule): void;
  evoStep(count: number): void;
  evoToggle(): void;
  evoAdoptBest(): void;
  evoReseedLife(): void;
  evoReset(): void;
}

const HISTORY_LIMIT = 400;

export const useStore = create<AppState>((set, get) => ({
  bridge: detectBridge(),
  toast: null,

  fileName: null,
  sourceBuffer: null,
  editedBuffer: null,
  peaks: null,
  editedPeaks: null,
  audioEdit: { ...defaultAudioEdit },
  audioRendering: false,
  audioRenderStage: '',
  audioPreviewing: 'none',

  transcribing: false,
  transcribeStage: '',
  transcribeProgress: 0,
  reference: null,
  onsetTimes: [],
  detectedBpm: 0,

  genome: null,
  performance: defaultPerformanceGenome(),
  score: null,
  events: [],
  critic: null,

  playing: false,
  activePitches: [],
  positionSec: 0,
  currentBeat: 0,
  durationSec: 0,

  evoConfig: defaultEvolutionConfig(),
  evoRunning: false,
  evoGeneration: 0,
  history: [],
  lifeCells: null,
  lifeWidth: 48,
  lifeHeight: 24,
  actionLabels: [],
  actionProbs: [],
  hiddenActivations: [],
  bestReward: 0,
  lastAction: '',

  notify(kind, message) {
    set({ toast: { kind, message, at: Date.now() } });
  },

  async loadArrayBuffer(data, name) {
    try {
      await ensureRunning();
      const buffer = await decodeAudioFile(data);
      get().stopPlayback();
      get().stopPreview();
      set({
        fileName: name,
        sourceBuffer: buffer,
        editedBuffer: null,
        peaks: waveformPeaks(buffer),
        editedPeaks: null,
        reference: null,
        genome: null,
        score: null,
        events: [],
        critic: null,
        onsetTimes: [],
        history: [],
        evoGeneration: 0,
        lifeCells: null,
      });
      engine = null;
      get().notify(
        'success',
        `${name} を読み込みました（${buffer.duration.toFixed(1)} 秒 / ${buffer.sampleRate} Hz）`,
      );
    } catch (err) {
      get().notify('error', `読み込みに失敗しました: ${err instanceof Error ? err.message : err}`);
    }
  },

  async loadFile(file) {
    const data = await file.arrayBuffer();
    await get().loadArrayBuffer(data, file.name);
  },

  async loadSample(fileName) {
    try {
      const data = await get().bridge.loadSample(fileName);
      await get().loadArrayBuffer(data, fileName);
    } catch (err) {
      get().notify('error', `サンプル読み込みに失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  setAudioEdit(patch) {
    set({ audioEdit: { ...get().audioEdit, ...patch } });
  },

  resetAudioEdit() {
    set({ audioEdit: { ...defaultAudioEdit }, editedBuffer: null, editedPeaks: null });
  },

  async renderAudio() {
    const { sourceBuffer, audioEdit } = get();
    if (!sourceBuffer) {
      get().notify('error', 'まず mp3 を読み込んでください');
      return;
    }
    set({ audioRendering: true, audioRenderStage: '準備中' });
    await yieldToUi();
    try {
      const rendered = await renderEdit(sourceBuffer, audioEdit, (stage) => {
        set({ audioRenderStage: stage });
      });
      set({
        editedBuffer: rendered,
        editedPeaks: waveformPeaks(rendered),
        audioRendering: false,
        audioRenderStage: '',
      });
      get().notify('success', `編集を反映しました（${rendered.duration.toFixed(1)} 秒）`);
    } catch (err) {
      set({ audioRendering: false, audioRenderStage: '' });
      get().notify('error', `レンダリング失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  async previewAudio(which) {
    const state = get();
    const buffer = which === 'edited' ? state.editedBuffer : state.sourceBuffer;
    if (!buffer) {
      get().notify('error', which === 'edited' ? 'まだ編集結果がありません' : 'mp3 未読み込みです');
      return;
    }
    get().stopPreview();
    await ensureRunning();
    const ctx = audioContext();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.onended = () => {
      if (previewSource === src) {
        previewSource = null;
        set({ audioPreviewing: 'none' });
      }
    };
    src.start();
    previewSource = src;
    set({ audioPreviewing: which });
  },

  stopPreview() {
    if (previewSource) {
      try {
        previewSource.stop();
      } catch {
        /* already stopped */
      }
      previewSource = null;
    }
    set({ audioPreviewing: 'none' });
  },

  async exportAudio(format) {
    const state = get();
    const buffer = state.editedBuffer ?? state.sourceBuffer;
    if (!buffer) {
      get().notify('error', 'mp3 未読み込みです');
      return;
    }
    if (!state.editedBuffer) {
      get().notify('info', '編集が未反映のため、元音源をそのまま書き出します');
    }
    const base = (state.fileName ?? 'audio').replace(/\.[^.]+$/, '');
    try {
      const bytes =
        format === 'mp3' ? encodeMp3FromAudioBuffer(buffer, { kbps: 192 }) : encodeWavFromAudioBuffer(buffer);
      const result = await state.bridge.saveFile(
        `${base}-edited.${format}`,
        bytes,
        format === 'mp3' ? 'audio/mpeg' : 'audio/wav',
      );
      if (result.cancelled) return;
      if (result.ok) get().notify('success', `書き出しました: ${result.path ?? base}`);
      else get().notify('error', `書き出し失敗: ${result.error ?? '不明なエラー'}`);
    } catch (err) {
      get().notify('error', `エンコード失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  async runTranscription() {
    const state = get();
    const buffer = state.editedBuffer ?? state.sourceBuffer;
    if (!buffer) {
      get().notify('error', 'mp3 未読み込みです');
      return;
    }
    set({ transcribing: true, transcribeProgress: 0, transcribeStage: '準備中' });
    await yieldToUi();

    try {
      const mono = toMono(buffer);
      // The analysis is synchronous; yield first so the spinner can paint.
      await yieldToUi();
      let lastPaint = 0;
      const result = transcribe(mono, buffer.sampleRate, {
        title: (state.fileName ?? 'Untitled').replace(/\.[^.]+$/, ''),
        onProgress: (stage, ratio) => {
          const now = Date.now();
          if (now - lastPaint > 90 || ratio >= 1) {
            lastPaint = now;
            set({ transcribeStage: stage, transcribeProgress: ratio });
          }
        },
      });

      const genome = scoreToGenome(result.score);
      const score = applyScoreGenome(genome);
      const events = performScore(score, get().performance);
      const critic = evaluate(score, result.score);

      engine = null;
      set({
        transcribing: false,
        transcribeStage: '',
        transcribeProgress: 1,
        reference: result.score,
        onsetTimes: result.onsetTimes,
        detectedBpm: result.detectedBpm,
        genome,
        score,
        events,
        critic,
        history: [],
        evoGeneration: 0,
        durationSec: events.reduce((a, e) => Math.max(a, e.time + e.duration), 0) + 0.4,
      });
      transport().load(events);
      get().notify(
        'success',
        `採譜完了: ${result.score.notes.length} 音 / 推定 ${result.detectedBpm} BPM`,
      );
    } catch (err) {
      set({ transcribing: false, transcribeStage: '' });
      get().notify('error', `採譜に失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  setGene(key, value) {
    const genome = get().genome;
    if (!genome) return;
    const next: ScoreGenome = {
      ...genome,
      globals: { ...genome.globals, [key]: clampGene(key, value) },
    };
    set({ genome: next });
    get().rebuild();
  },

  setPerfGene(key, value) {
    const spec = PERFORMANCE_GENES.find((g) => g.key === key);
    let v = value;
    if (spec) {
      v = Math.max(spec.min, Math.min(spec.max, value));
      if (spec.integer) v = Math.round(v);
    }
    set({ performance: { ...get().performance, [key]: v } });
    get().rebuild();
  },

  setMatrixCell(row, col, value) {
    const genome = get().genome;
    if (!genome || !genome.matrix[row]) return;
    const matrix = genome.matrix.map((r, i) =>
      i === row ? r.map((c, j) => (j === col ? value : c)) : r,
    );
    set({ genome: { ...genome, matrix } });
    get().rebuild();
  },

  randomizeSeed(which) {
    const seed = 1 + Math.floor(Math.random() * 99998);
    if (which === 'score') get().setGene('seed', seed);
    else get().setPerfGene('seed', seed);
  },

  rebuild() {
    const { genome, performance, reference } = get();
    if (!genome) return;
    const score = applyScoreGenome(genome);
    const events = performScore(score, performance);
    const critic = reference ? evaluate(score, reference) : null;
    set({
      score,
      events,
      critic,
      durationSec: events.reduce((a, e) => Math.max(a, e.time + e.duration), 0) + 0.4,
    });
    transport().setSynthOptions({
      attack: performance.attack,
      release: performance.release,
      reverb: performance.reverb,
    });
    transport().load(events);
  },

  resetGenomes() {
    const reference = get().reference;
    if (!reference) return;
    set({ genome: scoreToGenome(reference), performance: defaultPerformanceGenome() });
    engine = null;
    set({ history: [], evoGeneration: 0 });
    get().rebuild();
    get().notify('info', '数値を採譜直後の状態に戻しました');
  },

  async play() {
    const { events } = get();
    if (events.length === 0) {
      get().notify('error', 'まだ楽譜がありません。採譜を実行してください');
      return;
    }
    get().stopPreview();
    const p = transport();
    p.setSynthOptions({
      attack: get().performance.attack,
      release: get().performance.release,
      reverb: get().performance.reverb,
    });
    await p.play();
    set({ playing: true });
  },

  pause() {
    transport().pause();
    set({ playing: false, activePitches: [] });
  },

  stopPlayback() {
    if (player) player.stop();
    set({ playing: false, activePitches: [], positionSec: 0, currentBeat: 0 });
  },

  seek(seconds) {
    transport().seek(seconds);
    set({ positionSec: seconds });
  },

  async exportPdf() {
    const { score, genome, performance, critic, bridge, reference } = get();
    if (!score || !genome) {
      get().notify('error', 'まだ楽譜がありません');
      return;
    }
    try {
      const appendix = [
        {
          title: 'Score genome (changing these changes the piece)',
          rows: SCORE_GENES.map(
            (g) => [g.key, String(Number(genome.globals[g.key]?.toFixed?.(4) ?? genome.globals[g.key]))] as [string, string],
          ),
        },
        {
          title: 'Performance genome (changing these changes the reading)',
          rows: PERFORMANCE_GENES.map(
            (g) => [g.key, String(Number(performance[g.key]?.toFixed?.(4) ?? performance[g.key]))] as [string, string],
          ),
        },
        {
          title: 'Critic',
          rows: critic
            ? ([
                ['total', critic.total.toFixed(4)],
                ...Object.entries(critic.parts).map(
                  ([k, v]) => [k, (v as number).toFixed(4)] as [string, string],
                ),
              ] as [string, string][])
            : ([['total', 'n/a']] as [string, string][]),
        },
        {
          title: 'Notes',
          rows: [
            ['note count', String(score.notes.length)],
            ['reference note count', String(reference?.notes.length ?? 0)],
            ['bpm', score.bpm.toFixed(1)],
            ['meter', `${score.timeSignature[0]}/${score.timeSignature[1]}`],
          ] as [string, string][],
        },
      ];
      const bytes = scorePdfBytes(score, {
        appendix,
        subtitle: `generated by Jazz Morph — ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
      });
      const base = score.title.replace(/[^\w\-]+/g, '_') || 'score';
      const result = await bridge.saveFile(`${base}.pdf`, bytes, 'application/pdf');
      if (result.cancelled) return;
      if (result.ok) get().notify('success', `PDF を書き出しました: ${result.path ?? base}.pdf`);
      else get().notify('error', `PDF 書き出し失敗: ${result.error ?? '不明なエラー'}`);
    } catch (err) {
      get().notify('error', `PDF 生成失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  async exportGenome() {
    const { genome, performance, bridge, evoConfig } = get();
    if (!genome) {
      get().notify('error', 'まだ数値がありません');
      return;
    }
    const payload = JSON.stringify({ genome, performance, evoConfig }, null, 2);
    const bytes = new TextEncoder().encode(payload);
    const result = await bridge.saveFile('jazz-morph-genome.json', bytes, 'application/json');
    if (result.ok) get().notify('success', '数値を JSON で保存しました');
  },

  importGenome(json) {
    try {
      const parsed = JSON.parse(json) as {
        genome?: ScoreGenome;
        performance?: PerformanceGenome;
      };
      if (!parsed.genome) throw new Error('genome フィールドがありません');
      set({
        genome: parsed.genome,
        performance: parsed.performance ?? get().performance,
      });
      engine = null;
      get().rebuild();
      get().notify('success', '数値を読み込みました');
    } catch (err) {
      get().notify('error', `JSON の読み込みに失敗: ${err instanceof Error ? err.message : err}`);
    }
  },

  ensureEngine() {
    const { reference, genome, performance, evoConfig } = get();
    if (!reference || !genome) return null;
    if (!engine) {
      engine = new EvolutionEngine(reference, genome, performance, evoConfig);
      set({
        actionLabels: engine.actionLabels(),
        lifeWidth: engine.grid.width,
        lifeHeight: engine.grid.height,
        lifeCells: engine.grid.snapshot(),
        bestReward: engine.best.reward,
      });
    }
    return engine;
  },

  setEvoConfig(patch) {
    const next = { ...get().evoConfig, ...patch };
    set({ evoConfig: next });
    if (engine) {
      engine.config = { ...engine.config, ...patch };
      if (patch.rule) engine.setRule(patch.rule);
      if (patch.learningRate !== undefined) engine.net.learningRate = patch.learningRate;
      // Changing the mutation target changes the action space, so rebuild.
      if (patch.target) engine = null;
    }
  },

  setLifeRule(rule) {
    get().setEvoConfig({ rule });
  },

  evoStep(count) {
    const e = get().ensureEngine();
    if (!e) {
      get().notify('error', '先に採譜を実行してください');
      return;
    }
    for (let i = 0; i < count; i++) e.step();
    const snap = e.net.snapshot();
    set({
      genome: structuredClone(e.genome),
      performance: { ...e.performance },
      history: e.history.slice(-HISTORY_LIMIT),
      evoGeneration: e.generation,
      lifeCells: e.grid.snapshot(),
      actionProbs: snap.probs,
      hiddenActivations: snap.hidden,
      bestReward: e.best.reward,
      lastAction: e.history[e.history.length - 1]?.actionLabel ?? '',
    });
    get().rebuild();
  },

  evoToggle() {
    if (get().evoRunning) {
      if (evoTimer !== null) {
        clearInterval(evoTimer);
        evoTimer = null;
      }
      set({ evoRunning: false });
      return;
    }
    const e = get().ensureEngine();
    if (!e) {
      get().notify('error', '先に採譜を実行してください');
      return;
    }
    set({ evoRunning: true });
    // Batches of 3 generations per tick: fast enough to look alive, slow
    // enough that re-rendering the score stays smooth.
    evoTimer = setInterval(() => {
      if (!get().evoRunning) return;
      get().evoStep(3);
    }, 90);
  },

  evoAdoptBest() {
    if (!engine) return;
    engine.adoptBest();
    set({
      genome: structuredClone(engine.genome),
      performance: { ...engine.performance },
      bestReward: engine.best.reward,
    });
    get().rebuild();
    get().notify('success', `最良個体を採用しました（報酬 ${engine.best.reward.toFixed(3)}）`);
  },

  evoReseedLife() {
    const e = get().ensureEngine();
    if (!e) return;
    e.grid.seedPatterns({
      next: Math.random,
      range: (lo, hi) => lo + Math.random() * (hi - lo),
      int: (lo, hi) => Math.floor(lo + Math.random() * (hi - lo + 1)),
      normal: () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.1547,
      pick: (items) => items[Math.floor(Math.random() * items.length)],
    });
    set({ lifeCells: e.grid.snapshot() });
  },

  evoReset() {
    if (evoTimer !== null) {
      clearInterval(evoTimer);
      evoTimer = null;
    }
    engine = null;
    set({
      evoRunning: false,
      history: [],
      evoGeneration: 0,
      lifeCells: null,
      actionProbs: [],
      hiddenActivations: [],
      bestReward: 0,
      lastAction: '',
    });
    get().notify('info', '進化エンジンを初期化しました');
  },
}));

export { SCORE_GENES, PERFORMANCE_GENES };
