import { useCanvas } from './useCanvas';

export interface LifeViewProps {
  cells: Uint8Array | null;
  width: number;
  height: number;
  /** Column index -> gene name, so the grid reads as a genome map. */
  columnLabels?: string[];
  pixelHeight?: number;
}

/**
 * The automaton, drawn as a genome map: each column is one gene of the action
 * space, so a busy column literally means "this parameter is being pushed hard
 * right now".
 */
export function LifeView({
  cells,
  width,
  height,
  columnLabels,
  pixelHeight = 168,
}: LifeViewProps) {
  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0f';
      ctx.fillRect(0, 0, w, h);
      if (!cells) {
        ctx.fillStyle = '#4b5565';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('進化エンジン未初期化', w / 2, h / 2);
        return;
      }

      const cw = w / width;
      const ch = h / height;

      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (!cells[y * width + x]) continue;
          // Hue drifts across the grid so structures are easy to track.
          const t = x / width;
          const r = Math.round(120 + t * 136);
          const g = Math.round(190 - t * 40);
          const b = Math.round(150 - t * 60);
          ctx.fillStyle = `rgb(${r},${g},${b})`;
          ctx.fillRect(x * cw, y * ch, Math.max(1, cw - 0.6), Math.max(1, ch - 0.6));
        }
      }

      ctx.strokeStyle = 'rgba(42,49,64,0.55)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      for (let x = 0; x <= width; x += 4) {
        ctx.moveTo(x * cw, 0);
        ctx.lineTo(x * cw, h);
      }
      ctx.stroke();

      if (columnLabels && cw > 3) {
        ctx.fillStyle = 'rgba(102,112,133,0.9)';
        ctx.font = '7px ui-monospace, monospace';
        ctx.textAlign = 'left';
        for (let x = 0; x < Math.min(width, columnLabels.length); x += 6) {
          const label = columnLabels[x]?.split(' ')[0]?.replace(/^(score|perf)\./, '') ?? '';
          ctx.save();
          ctx.translate(x * cw + 1, h - 2);
          ctx.rotate(-Math.PI / 2);
          ctx.fillText(label.slice(0, 12), 0, 0);
          ctx.restore();
        }
      }
    },
    pixelHeight,
    [cells, width, height, columnLabels?.length],
  );

  return <canvas ref={ref} />;
}
