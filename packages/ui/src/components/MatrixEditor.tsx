import { useState } from 'react';
import { MATRIX_COLUMNS, midiToName } from '@jazz-morph/core';
import { useStore } from '../state/store';

const PAGE = 40;

const COLUMN_META: Record<string, { label: string; step: number; hint: string }> = {
  pitch: { label: 'pitch', step: 1, hint: 'MIDI 音高' },
  start: { label: 'start', step: 0.25, hint: '開始（拍）' },
  dur: { label: 'dur', step: 0.25, hint: '長さ（拍）' },
  vel: { label: 'vel', step: 0.05, hint: '強さ 0–1' },
  staff: { label: 'staff', step: 1, hint: '0=高音部 1=低音部' },
};

/**
 * The score as raw numbers. Editing a cell rewrites the piece — this is the
 * "楽譜の数値" half of the spec, and it is the same array the CA mutates.
 */
export function MatrixEditor() {
  const genome = useStore((s) => s.genome);
  const setMatrixCell = useStore((s) => s.setMatrixCell);
  const activePitches = useStore((s) => s.activePitches);
  const currentBeat = useStore((s) => s.currentBeat);
  const [page, setPage] = useState(0);

  if (!genome) {
    return <p className="panel-note">採譜すると、楽譜が数値の表として編集できるようになります。</p>;
  }

  const rows = genome.matrix;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(page, pages - 1);
  const from = safePage * PAGE;
  const slice = rows.slice(from, from + PAGE);
  const activeSet = new Set(activePitches);

  return (
    <div>
      <div className="row tight" style={{ marginBottom: 8 }}>
        <span className="kv">
          <b>{rows.length}</b> 音 / 列: {MATRIX_COLUMNS.join(', ')}
        </span>
        <span className="spacer" />
        <button
          className="small"
          disabled={safePage === 0}
          onClick={() => setPage(safePage - 1)}
        >
          ◀
        </button>
        <span className="kv">
          {from + 1}–{Math.min(rows.length, from + PAGE)} / {rows.length}
        </span>
        <button
          className="small"
          disabled={safePage >= pages - 1}
          onClick={() => setPage(safePage + 1)}
        >
          ▶
        </button>
      </div>

      <div className="scroll-y">
        <table className="matrix">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>#</th>
              <th style={{ textAlign: 'left' }}>note</th>
              {MATRIX_COLUMNS.map((c) => (
                <th key={c} title={COLUMN_META[c]?.hint}>
                  {COLUMN_META[c]?.label ?? c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((row, i) => {
              const index = from + i;
              const sounding =
                activeSet.has(Math.round(row[0])) && Math.abs(row[1] - currentBeat) < 1.5;
              return (
                <tr key={index} className={sounding ? 'active' : undefined}>
                  <td className="idx">{index}</td>
                  <td className="name">{midiToName(row[0])}</td>
                  {MATRIX_COLUMNS.map((c, col) => (
                    <td key={c}>
                      <input
                        type="number"
                        step={COLUMN_META[c]?.step ?? 0.25}
                        value={Number((row[col] ?? 0).toFixed(4))}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) setMatrixCell(index, col, v);
                        }}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
