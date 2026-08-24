import { useState } from 'react';
import { PERFORMANCE_GENES, SCORE_GENES, useStore } from '../state/store';
import { GeneSlider } from './Slider';
import { MatrixEditor } from './MatrixEditor';

/**
 * The two numeric views of the music, side by side:
 * left = the piece, right = the reading of it.
 */
export function GenomePanel() {
  const s = useStore();
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  if (!s.genome) {
    return (
      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">6. 数値表現</h2>
        </div>
        <p className="panel-note">
          まず音源を読み込んで採譜してください。採譜後、曲は 2 種類の数値ベクトルに変換されます。
        </p>
      </section>
    );
  }

  return (
    <div className="grid">
      <section className="panel">
        <p className="note-block">
          <b>楽譜の数値</b>（左・金色）を動かすと<b>曲そのもの</b>が変わります。音高・リズム・密度・
          調・ブルーノート量など、譜面に書かれる内容を決めるパラメータです。
          <br />
          <b>演奏の数値</b>（右・青緑）を動かしても<b>譜面は変わりません</b>。スウィング量、
          タイミングの揺れ、アクセント、音色など「同じ譜面をどう弾くか」だけが変わります。
        </p>
      </section>

      <div className="grid two">
        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">楽譜の数値 — 曲が変わる</h2>
            <span className="spacer" />
            <button className="small" onClick={() => s.randomizeSeed('score')}>
              seed
            </button>
          </div>
          {SCORE_GENES.map((gene) => (
            <GeneSlider
              key={gene.key}
              spec={gene}
              variant="score"
              value={s.genome!.globals[gene.key] ?? gene.min}
              onChange={(v) => s.setGene(gene.key, v)}
            />
          ))}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2 className="panel-title">演奏の数値 — 雰囲気が変わる</h2>
            <span className="spacer" />
            <button className="small" onClick={() => s.randomizeSeed('performance')}>
              seed
            </button>
          </div>
          {PERFORMANCE_GENES.map((gene) => (
            <GeneSlider
              key={gene.key}
              spec={gene}
              variant="perf"
              value={s.performance[gene.key] ?? gene.min}
              onChange={(v) => s.setPerfGene(gene.key, v)}
            />
          ))}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2 className="panel-title">楽譜そのものの数値行列</h2>
          <span className="panel-note">
            1 行 = 1 音。セルを書き換えると即座に譜面と演奏に反映されます
          </span>
          <span className="spacer" />
          <button className="small" onClick={() => void s.exportGenome()}>
            JSON 保存
          </button>
          <button className="small" onClick={() => setShowImport(!showImport)}>
            JSON 読込
          </button>
          <button className="small danger" onClick={() => s.resetGenomes()}>
            初期化
          </button>
        </div>
        {showImport ? (
          <div style={{ marginBottom: 10 }}>
            <textarea
              rows={4}
              placeholder='{"genome": {...}, "performance": {...}}'
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="row" style={{ marginTop: 6 }}>
              <button
                onClick={() => {
                  s.importGenome(importText);
                  setShowImport(false);
                }}
              >
                読み込む
              </button>
            </div>
          </div>
        ) : null}
        <MatrixEditor />
      </section>
    </div>
  );
}
