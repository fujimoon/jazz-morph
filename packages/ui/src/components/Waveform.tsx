import { useCanvas } from './useCanvas';

export interface WaveformProps {
  /** Interleaved [min, max] pairs, as produced by `waveformPeaks`. */
  peaks: Float32Array | null;
  /** Detected onsets in seconds, drawn as tick marks. */
  onsets?: number[];
  durationSec?: number;
  color?: string;
  height?: number;
  label?: string;
}

export function Waveform({
  peaks,
  onsets = [],
  durationSec = 0,
  color = '#d8a657',
  height = 84,
  label,
}: WaveformProps) {
  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0f';
      ctx.fillRect(0, 0, w, h);

      const mid = h / 2;
      ctx.strokeStyle = '#222835';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, mid);
      ctx.lineTo(w, mid);
      ctx.stroke();

      if (!peaks || peaks.length < 4) {
        ctx.fillStyle = '#4b5565';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('音源が読み込まれていません', w / 2, mid + 4);
        return;
      }

      const buckets = peaks.length / 2;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = 0; x < w; x++) {
        const b = Math.min(buckets - 1, Math.floor((x / w) * buckets));
        const lo = peaks[b * 2];
        const hi = peaks[b * 2 + 1];
        ctx.moveTo(x + 0.5, mid - hi * mid * 0.94);
        ctx.lineTo(x + 0.5, mid - lo * mid * 0.94);
      }
      ctx.stroke();

      if (onsets.length > 0 && durationSec > 0) {
        ctx.strokeStyle = 'rgba(78, 201, 176, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const t of onsets) {
          const x = (t / durationSec) * w;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, 7);
        }
        ctx.stroke();
      }

      if (label) {
        ctx.fillStyle = 'rgba(152, 162, 179, 0.75)';
        ctx.font = '10px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(label, 6, 12);
      }
    },
    height,
    [peaks, onsets, durationSec, color, label],
  );

  return <canvas ref={ref} />;
}
