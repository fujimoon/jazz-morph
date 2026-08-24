import { RULES, type LifeRule } from '@jazz-morph/core';
import { useStore } from '../state/store';
import { LifeView } from './LifeView';
import { NetworkView } from './NetworkView';
import { RewardChart } from './RewardChart';
import { Slider } from './Slider';

const PART_LABELS: Record<string, string> = {
  keyFit: '調性の一貫性',
  melody: '旋律の滑らかさ',
  rhythm: 'リズムの骨格',
  range: '音域の妥当性',
  consonance: '和声の協和',
  density: '音数の妥当性',
  contour: '原曲との輪郭一致',
  novelty: '適度な新規性',
};

/**
 * Rebuild the observation vector the policy net saw last step, so the network
 * view shows real inputs rather than placeholders. Mirrors
 * `EvolutionEngine.observe()`.
 */
function observationFrom(
  last: ReturnType<typeof useStore.getState>['history'][number] | undefined,
  cellCount: number,
  bestReward: number,
): number[] {
  if (!last) return [];
  return [
    last.parts.keyFit,
    last.parts.melody,
    last.parts.rhythm,
    last.parts.range,
    last.parts.consonance,
    last.parts.density,
    last.parts.contour,
    last.parts.novelty,
    (last.parts.keyFit + last.parts.melody) / 2,
    last.performanceScore,
    cellCount > 0 ? last.lifePopulation / cellCount : 0,
    last.lifeActivity,
    Math.min(1, last.generation / 500),
    last.reward,
    Math.max(0, bestReward - last.reward),
  ];
}

export function EmergencePanel() {
  const s = useStore();
  const last = s.history[s.history.length - 1];
  const cellCount = s.lifeWidth * s.lifeHeight;
  const observation = observationFrom(last, cellCount, s.bestReward);
  const ready = s.reference !== null && s.genome !== null;

  const accepted = s.history.filter((h) => h.accepted).length;

  return (
    <div className="grid">
      <section className="panel">
        <p className="note-block">
          セルオートマトン（ライフゲーム系）が「どのパラメータをどれだけ動かすか」の候補を
          創発的に生み出し、方策ネットワーク（REINFORCE + 価値ベースライン）が
          「その変異が報酬を上げたか」を学習します。報酬は 8 つの音楽性指標の重み付き和なので、
          調性が壊れる・跳躍が過大・音域が異常といった<b>検討はずれな方向へは進みません</b>。
          採択された変異はその場で譜面と演奏に反映されるので、再生しながら回すと変化が聴けます。
        </p>
      </section>

      <div className="grid side">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">7. 創発エンジン</h2>
            <span className="panel-note">
              世代 <b>{s.evoGeneration}</b> · 採択 {accepted}/{s.history.length}
            </span>
          </div>

          <div className="row">
            <button
              className="primary"
              disabled={!ready}
              onClick={() => s.evoToggle()}
            >
              {s.evoRunning ? '⏸ 停止' : '▶ 連続実行'}
            </button>
            <button disabled={!ready || s.evoRunning} onClick={() => s.evoStep(1)}>
              +1 世代
            </button>
            <button disabled={!ready || s.evoRunning} onClick={() => s.evoStep(25)}>
              +25
            </button>
            <button disabled={!ready || s.evoRunning} onClick={() => s.evoStep(200)}>
              +200
            </button>
            <span className="spacer" />
            <button disabled={!ready} onClick={() => s.evoAdoptBest()}>
              最良個体を採用
            </button>
            <button disabled={!ready} onClick={() => s.evoReseedLife()}>
              盤面リセット
            </button>
            <button className="danger" onClick={() => s.evoReset()}>
              エンジン初期化
            </button>
          </div>

          <div className="stat-grid" style={{ marginTop: 12 }}>
            <div className="stat">
              <div className="stat-label">現在の報酬</div>
              <div className="stat-value">{(last?.reward ?? 0).toFixed(4)}</div>
              <div className="meter">
                <i style={{ width: `${Math.round((last?.reward ?? 0) * 100)}%` }} />
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">最良</div>
              <div className="stat-value">{s.bestReward.toFixed(4)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">価値推定</div>
              <div className="stat-value">{(last?.valueEstimate ?? 0).toFixed(3)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">アドバンテージ</div>
              <div className="stat-value">{(last?.advantage ?? 0).toFixed(3)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">演奏スコア</div>
              <div className="stat-value">{(last?.performanceScore ?? 0).toFixed(3)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">生存セル</div>
              <div className="stat-value">{last?.lifePopulation ?? 0}</div>
            </div>
          </div>

          <div className="panel-head" style={{ marginTop: 16 }}>
            <h2 className="panel-title">学習曲線</h2>
            <span className="panel-note">
              直近の選択: <b>{s.lastAction || '—'}</b>
            </span>
          </div>
          <RewardChart history={s.history} />

          <div className="panel-head" style={{ marginTop: 16 }}>
            <h2 className="panel-title">方策ネットワーク</h2>
            <span className="panel-note">
              入力 {observation.length} → 隠れ {s.hiddenActivations.length} → 行動{' '}
              {s.actionProbs.length}
            </span>
          </div>
          <NetworkView
            observation={observation}
            hidden={s.hiddenActivations}
            probs={s.actionProbs}
            labels={s.actionLabels}
          />

          <div className="panel-head" style={{ marginTop: 16 }}>
            <h2 className="panel-title">セルオートマトン（遺伝子マップ）</h2>
            <span className="panel-note">{RULES[s.evoConfig.rule].description}</span>
          </div>
          <LifeView
            cells={s.lifeCells}
            width={s.lifeWidth}
            height={s.lifeHeight}
            columnLabels={s.actionLabels}
          />
        </section>

        <div className="grid">
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">エンジン設定</h2>
            </div>
            <label className="slider">
              <span className="slider-label">
                <b>CA ルール</b>
                <span className="slider-hint">創発の性格が変わります</span>
              </span>
              <select
                value={s.evoConfig.rule}
                onChange={(e) => s.setLifeRule(e.target.value as LifeRule)}
                style={{ gridColumn: 'span 2' }}
              >
                {(Object.keys(RULES) as LifeRule[]).map((r) => (
                  <option key={r} value={r}>
                    {RULES[r].label}
                  </option>
                ))}
              </select>
            </label>

            <label className="slider">
              <span className="slider-label">
                <b>変異対象</b>
                <span className="slider-hint">どちらの数値を進化させるか</span>
              </span>
              <select
                value={s.evoConfig.target}
                onChange={(e) =>
                  s.setEvoConfig({ target: e.target.value as 'score' | 'performance' | 'both' })
                }
                style={{ gridColumn: 'span 2' }}
              >
                <option value="both">両方</option>
                <option value="score">楽譜だけ（曲が変わる）</option>
                <option value="performance">演奏だけ（雰囲気が変わる）</option>
              </select>
            </label>

            <Slider
              label="変異の強さ"
              hint="1 世代あたりの振れ幅"
              min={0.01}
              max={0.5}
              step={0.01}
              value={s.evoConfig.mutationScale}
              onChange={(v) => s.setEvoConfig({ mutationScale: v })}
              variant="perf"
            />
            <Slider
              label="学習率"
              hint="方策の更新幅"
              min={0.001}
              max={0.15}
              step={0.001}
              value={s.evoConfig.learningRate}
              onChange={(v) => s.setEvoConfig({ learningRate: v })}
              variant="perf"
            />
            <Slider
              label="探索許容"
              hint="悪化を受け入れる幅。0 で純粋な山登り"
              min={0}
              max={0.02}
              step={0.0005}
              value={s.evoConfig.exploration}
              onChange={(v) => s.setEvoConfig({ exploration: v })}
              variant="perf"
            />
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">音楽性の内訳（報酬の重み）</h2>
              <span className="panel-note">重みを変えると評価軸が変わります</span>
            </div>
            {(Object.keys(s.evoConfig.weights) as (keyof typeof s.evoConfig.weights)[]).map(
              (key) => (
                <div key={key}>
                  <Slider
                    label={PART_LABELS[key] ?? key}
                    hint={`現在値 ${(last?.parts?.[key] ?? s.critic?.parts?.[key] ?? 0).toFixed(3)}`}
                    min={0}
                    max={2}
                    step={0.05}
                    value={s.evoConfig.weights[key]}
                    onChange={(v) =>
                      s.setEvoConfig({ weights: { ...s.evoConfig.weights, [key]: v } })
                    }
                  />
                  <div className="meter" style={{ margin: '0 0 6px 158px' }}>
                    <i
                      style={{
                        width: `${Math.round(
                          (last?.parts?.[key] ?? s.critic?.parts?.[key] ?? 0) * 100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              ),
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
