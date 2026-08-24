import { useMemo, useState } from 'react';
import {
  BASS_BOTTOM_STEP,
  TREBLE_BOTTOM_STEP,
  keyName,
  keySignatureAlters,
  layoutMeasures,
  type Score,
} from '@jazz-morph/core';
import { useCanvas } from './useCanvas';

export interface ScoreViewProps {
  score: Score | null;
  currentBeat: number;
  activePitches: number[];
  playing: boolean;
  height?: number;
}

const SPACE = 7;
const STAFF_H = SPACE * 4;
const GAP = SPACE * 7;
const INK = '#1d1a14';
const HILITE = '#c8791f';

/**
 * On-screen staff view: a scrolling window over the grand staff with a live
 * playhead. Deliberately lighter than the PDF engraver (no beams, no rests) —
 * it exists to be followed in real time, and the PDF is the printable artefact.
 */
export function ScoreView({
  score,
  currentBeat,
  activePitches,
  playing,
  height = 210,
}: ScoreViewProps) {
  const [manualBar, setManualBar] = useState(0);
  const measures = useMemo(() => (score ? layoutMeasures(score) : []), [score]);
  const beatsPerBar = score?.timeSignature[0] ?? 4;
  const activeSet = new Set(activePitches);

  const playBar = Math.floor(currentBeat / beatsPerBar);
  const barsPerView = 4;
  // Follow the playhead while it moves; let the user browse when stopped.
  const startBar = playing
    ? Math.max(0, Math.floor(playBar / barsPerView) * barsPerView)
    : Math.min(Math.max(0, measures.length - 1), manualBar);

  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#f7f5ef';
      ctx.fillRect(0, 0, w, h);

      if (!score || measures.length === 0) {
        ctx.fillStyle = '#8b8578';
        ctx.font = '12px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('採譜するとここに楽譜が表示されます', w / 2, h / 2);
        return;
      }

      const trebleTop = 42;
      const bassTop = trebleTop + STAFF_H + GAP;

      // header
      ctx.fillStyle = '#3d382c';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(score.title, 10, 18);
      ctx.font = '10px ui-monospace, monospace';
      ctx.fillStyle = '#8b8578';
      ctx.fillText(
        `${keyName(score.keyFifths)} · ${score.timeSignature[0]}/${score.timeSignature[1]} · ♩=${Math.round(score.bpm)} · ${score.notes.length} notes`,
        10,
        31,
      );

      const left = 12;
      const staffW = w - left - 12;
      drawStaff(ctx, left, trebleTop, staffW);
      drawStaff(ctx, left, bassTop, staffW);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(left, trebleTop);
      ctx.lineTo(left, bassTop + STAFF_H);
      ctx.stroke();

      let cursor = left + 6;
      drawTrebleClef(ctx, cursor, trebleTop);
      drawBassClef(ctx, cursor, bassTop);
      cursor += SPACE * 4.4;
      cursor += drawKeySig(ctx, cursor, trebleTop, bassTop, score.keyFifths);

      const shown = Math.min(barsPerView, measures.length - startBar);
      if (shown <= 0) return;
      const musicW = left + staffW - cursor;
      const barW = musicW / shown;

      for (let i = 0; i < shown; i++) {
        const measure = measures[startBar + i];
        const barX = cursor + i * barW;
        const noteX = barX + SPACE * 1.4;
        const noteW = barW - SPACE * 2.6;

        // bar line + number
        ctx.strokeStyle = 'rgba(29,26,20,0.7)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(barX + barW, trebleTop);
        ctx.lineTo(barX + barW, trebleTop + STAFF_H);
        ctx.moveTo(barX + barW, bassTop);
        ctx.lineTo(barX + barW, bassTop + STAFF_H);
        ctx.stroke();
        ctx.fillStyle = '#a8a294';
        ctx.font = '9px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(String(measure.index + 1), barX + 2, trebleTop - 6);

        for (const staff of ['treble', 'bass'] as const) {
          const top = staff === 'treble' ? trebleTop : bassTop;
          const bottomStep = staff === 'treble' ? TREBLE_BOTTOM_STEP : BASS_BOTTOM_STEP;
          const notes = staff === 'treble' ? measure.treble : measure.bass;
          for (const laid of notes) {
            const beatInBar = Math.max(
              0,
              Math.min(beatsPerBar, laid.note.start - measure.startBeat),
            );
            const x = noteX + (beatInBar / beatsPerBar) * noteW;
            const y = top + STAFF_H - laid.offset * (SPACE / 2);
            const on = activeSet.has(laid.note.pitch);
            drawNote(ctx, x, y, top, laid.offset, laid.glyph, laid.accidental, on);
          }
        }
      }

      // playhead
      const barIndexInView = playBar - startBar;
      if (barIndexInView >= 0 && barIndexInView < shown) {
        const frac = (currentBeat - playBar * beatsPerBar) / beatsPerBar;
        const x = cursor + (barIndexInView + Math.max(0, Math.min(1, frac))) * barW;
        ctx.strokeStyle = 'rgba(200, 121, 31, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x, trebleTop - 8);
        ctx.lineTo(x, bassTop + STAFF_H + 8);
        ctx.stroke();
      }
    },
    height,
    [score, startBar, currentBeat, activePitches.join(','), playing],
  );

  return (
    <div>
      <canvas ref={ref} className="score-canvas" />
      {measures.length > barsPerView ? (
        <div className="row tight" style={{ marginTop: 6 }}>
          <input
            type="range"
            min={0}
            max={Math.max(0, measures.length - 1)}
            step={barsPerView}
            value={startBar}
            disabled={playing}
            onChange={(e) => setManualBar(Number(e.target.value))}
            style={{ flex: 1 }}
          />
          <span className="kv">
            小節 <b>{startBar + 1}</b>–{Math.min(measures.length, startBar + barsPerView)} /{' '}
            {measures.length}
          </span>
        </div>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------- primitives

function drawStaff(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  ctx.strokeStyle = 'rgba(29,26,20,0.55)';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const ly = Math.round(y + i * SPACE) + 0.5;
    ctx.moveTo(x, ly);
    ctx.lineTo(x + w, ly);
  }
  ctx.stroke();
}

function drawTrebleClef(ctx: CanvasRenderingContext2D, x: number, top: number): void {
  const u = SPACE;
  const cx = x + u * 1.2;
  const g = top + u * 3;
  ctx.strokeStyle = INK;
  ctx.lineWidth = u * 0.24;
  ctx.beginPath();
  ctx.moveTo(cx + u * 0.5, top - u * 1.0);
  ctx.bezierCurveTo(cx - u, top + u * 0.1, cx + u * 1.1, top + u * 1.7, cx + u * 0.15, top + u * 2.4);
  ctx.bezierCurveTo(cx - u * 0.95, top + u * 3.2, cx - u * 1.45, top + u * 1.4, cx + u * 0.05, top + u * 0.9);
  ctx.bezierCurveTo(cx + u * 1.25, top + u * 0.4, cx + u * 1.95, top + u * 2.0, cx + u * 1.2, top + u * 3.5);
  ctx.bezierCurveTo(cx + u * 0.7, top + u * 4.5, cx - u * 0.3, top + u * 4.85, cx - u * 1.0, top + u * 4.2);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx - u * 0.1, g, u * 0.62, u * 0.68, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(cx - u * 0.05, top + u * 5.3, u * 0.28, 0, Math.PI * 2);
  ctx.fill();
}

function drawBassClef(ctx: CanvasRenderingContext2D, x: number, top: number): void {
  const u = SPACE;
  const cx = x + u * 0.9;
  const f = top + u * 1;
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.arc(cx, f, u * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = u * 0.26;
  ctx.beginPath();
  ctx.moveTo(cx + u * 0.35, f - u * 0.45);
  ctx.bezierCurveTo(cx + u * 1.95, f - u * 0.35, cx + u * 1.85, f + u * 1.05, cx + u * 0.9, f + u * 1.95);
  ctx.bezierCurveTo(cx + u * 0.4, f + u * 2.45, cx - u * 0.1, f + u * 2.65, cx - u * 0.7, f + u * 2.65);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + u * 2.1, f - u * 0.8, u * 0.24, 0, Math.PI * 2);
  ctx.arc(cx + u * 2.1, f + u * 0.8, u * 0.24, 0, Math.PI * 2);
  ctx.fill();
}

function drawAccidentalGlyph(
  ctx: CanvasRenderingContext2D,
  alter: number,
  x: number,
  y: number,
): void {
  const u = SPACE;
  ctx.strokeStyle = INK;
  if (alter > 0) {
    ctx.lineWidth = u * 0.13;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.22, y - u * 0.85);
    ctx.lineTo(x - u * 0.22, y + u * 0.75);
    ctx.moveTo(x + u * 0.22, y - u * 0.75);
    ctx.lineTo(x + u * 0.22, y + u * 0.85);
    ctx.stroke();
    ctx.lineWidth = u * 0.3;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.48, y - u * 0.18);
    ctx.lineTo(x + u * 0.48, y - u * 0.4);
    ctx.moveTo(x - u * 0.48, y + u * 0.5);
    ctx.lineTo(x + u * 0.48, y + u * 0.28);
    ctx.stroke();
  } else if (alter < 0) {
    ctx.lineWidth = u * 0.15;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.26, y - u * 1.25);
    ctx.lineTo(x - u * 0.26, y + u * 0.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - u * 0.26, y + u * 0.55);
    ctx.bezierCurveTo(x + u * 0.7, y + u * 0.1, x + u * 0.5, y + u * 0.95, x - u * 0.3, y + u * 1.1);
    ctx.stroke();
  } else {
    ctx.lineWidth = u * 0.13;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.26, y - u * 0.85);
    ctx.lineTo(x - u * 0.26, y + u * 0.7);
    ctx.moveTo(x + u * 0.26, y - u * 0.7);
    ctx.lineTo(x + u * 0.26, y + u * 0.85);
    ctx.stroke();
    ctx.lineWidth = u * 0.24;
    ctx.beginPath();
    ctx.moveTo(x - u * 0.26, y - u * 0.16);
    ctx.lineTo(x + u * 0.26, y - u * 0.32);
    ctx.moveTo(x - u * 0.26, y + u * 0.42);
    ctx.lineTo(x + u * 0.26, y + u * 0.26);
    ctx.stroke();
  }
}

function drawKeySig(
  ctx: CanvasRenderingContext2D,
  x: number,
  trebleTop: number,
  bassTop: number,
  fifths: number,
): number {
  const alters = keySignatureAlters(fifths);
  if (alters.size === 0) return 0;
  const order = fifths > 0 ? [3, 0, 4, 1, 5, 2, 6] : [6, 2, 5, 1, 4, 0, 3];
  const trebleOct: Record<number, number> =
    fifths > 0 ? { 3: 5, 0: 5, 4: 5, 1: 5, 5: 4, 2: 5, 6: 4 } : { 6: 4, 2: 5, 5: 4, 1: 5, 4: 4, 0: 5, 3: 4 };
  const bassOct: Record<number, number> =
    fifths > 0 ? { 3: 3, 0: 3, 4: 3, 1: 3, 5: 2, 2: 3, 6: 2 } : { 6: 2, 2: 3, 5: 2, 1: 3, 4: 2, 0: 3, 3: 2 };
  const count = Math.min(7, Math.abs(fifths));
  const alter = fifths > 0 ? 1 : -1;
  let cursor = x;
  for (let i = 0; i < count; i++) {
    const letter = order[i];
    const tStep = trebleOct[letter] * 7 + letter;
    const bStep = bassOct[letter] * 7 + letter;
    drawAccidentalGlyph(
      ctx,
      alter,
      cursor + SPACE * 0.5,
      trebleTop + STAFF_H - (tStep - TREBLE_BOTTOM_STEP) * (SPACE / 2),
    );
    drawAccidentalGlyph(
      ctx,
      alter,
      cursor + SPACE * 0.5,
      bassTop + STAFF_H - (bStep - BASS_BOTTOM_STEP) * (SPACE / 2),
    );
    cursor += SPACE * 1.2;
  }
  return cursor - x + SPACE * 0.8;
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  staffTop: number,
  offset: number,
  glyph: { head: string; flags: number; dotted: boolean },
  accidental: number | null,
  active: boolean,
): void {
  const u = SPACE;
  const color = active ? HILITE : INK;

  // ledger lines
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.9;
  const bottom = staffTop + STAFF_H;
  if (offset < -1) {
    for (let o = -2; o >= offset; o -= 2) {
      const ly = bottom - o * (u / 2);
      ctx.beginPath();
      ctx.moveTo(x - u * 1.1, ly);
      ctx.lineTo(x + u * 1.1, ly);
      ctx.stroke();
    }
  } else if (offset > 9) {
    for (let o = 10; o <= offset; o += 2) {
      const ly = bottom - o * (u / 2);
      ctx.beginPath();
      ctx.moveTo(x - u * 1.1, ly);
      ctx.lineTo(x + u * 1.1, ly);
      ctx.stroke();
    }
  }

  const rx = u * 0.62;
  const ry = u * 0.46;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, -0.35, 0, Math.PI * 2);
  if (glyph.head === 'quarter') {
    ctx.fill();
  } else {
    ctx.lineWidth = u * 0.16;
    ctx.stroke();
  }

  if (accidental !== null) drawAccidentalGlyph(ctx, accidental, x - u * 1.5, y);
  if (glyph.dotted) {
    ctx.beginPath();
    ctx.arc(x + rx + u * 0.42, y - u * 0.08, u * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }

  if (glyph.head !== 'whole') {
    const stemUp = offset < 5;
    const sx = stemUp ? x + rx - u * 0.06 : x - rx + u * 0.06;
    const sy = stemUp ? y - u * 3.3 : y + u * 3.3;
    ctx.lineWidth = u * 0.15;
    ctx.beginPath();
    ctx.moveTo(sx, y);
    ctx.lineTo(sx, sy);
    ctx.stroke();
    for (let f = 0; f < glyph.flags; f++) {
      const fy = sy + (stemUp ? 1 : -1) * f * u * 0.7;
      ctx.beginPath();
      ctx.moveTo(sx, fy);
      ctx.quadraticCurveTo(
        sx + u * 0.9,
        fy + (stemUp ? u * 0.7 : -u * 0.7),
        sx + u * 0.15,
        fy + (stemUp ? u * 1.7 : -u * 1.7),
      );
      ctx.stroke();
    }
  }
}
