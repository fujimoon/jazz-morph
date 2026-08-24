import type { StepRecord } from '@jazz-morph/core';
import { useCanvas } from './useCanvas';

export interface RewardChartProps {
  history: StepRecord[];
  pixelHeight?: number;
}

/**
 * The learning curve: reward per generation, the critic's own value estimate,
 * and the running best. If the orange line climbs and the dashed value line
 * tracks it, the network is learning something about this piece.
 */
export function RewardChart({ history, pixelHeight = 150 }: RewardChartProps) {
  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0f';
      ctx.fillRect(0, 0, w, h);

      const pad = { l: 30, r: 8, t: 8, b: 16 };
      const iw = w - pad.l - pad.r;
      const ih = h - pad.t - pad.b;

      ctx.strokeStyle = '#222835';
      ctx.lineWidth = 0.6;
      ctx.fillStyle = '#4b5565';
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'right';
      for (let i = 0; i <= 4; i++) {
        const v = i / 4;
        const y = pad.t + ih - v * ih;
        ctx.beginPath();
        ctx.moveTo(pad.l, y);
        ctx.lineTo(pad.l + iw, y);
        ctx.stroke();
        ctx.fillText(v.toFixed(2), pad.l - 4, y + 3);
      }

      if (history.length < 2) {
        ctx.fillStyle = '#4b5565';
        ctx.textAlign = 'center';
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillText('世代を進めると学習曲線が出ます', w / 2, h / 2);
        return;
      }

      const n = history.length;
      const xAt = (i: number) => pad.l + (i / (n - 1)) * iw;
      const yAt = (v: number) => pad.t + ih - Math.max(0, Math.min(1, v)) * ih;

      // rejected proposals as faint dots
      ctx.fillStyle = 'rgba(224,108,117,0.5)';
      for (let i = 0; i < n; i++) {
        if (history[i].accepted) continue;
        ctx.fillRect(xAt(i) - 0.8, yAt(history[i].reward) - 0.8, 1.8, 1.8);
      }

      const line = (get: (r: StepRecord) => number, color: string, dash: number[] = []) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        ctx.setLineDash(dash);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = xAt(i);
          const y = yAt(get(history[i]));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };

      line((r) => r.valueEstimate, 'rgba(180,142,173,0.9)', [3, 3]);
      line((r) => r.reward, '#d8a657');
      line((r) => r.bestReward, 'rgba(127,201,127,0.9)');

      ctx.fillStyle = '#667085';
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(`gen ${history[0].generation}`, pad.l, h - 4);
      ctx.textAlign = 'right';
      ctx.fillText(`gen ${history[n - 1].generation}`, pad.l + iw, h - 4);
    },
    pixelHeight,
    [history.length, history[history.length - 1]?.generation],
  );

  return (
    <div>
      <canvas ref={ref} />
      <div className="legend" style={{ marginTop: 6 }}>
        <span>
          <i style={{ background: '#d8a657' }} />
          報酬 (reward)
        </span>
        <span>
          <i style={{ background: 'rgba(127,201,127,0.9)' }} />
          最良
        </span>
        <span>
          <i style={{ background: 'rgba(180,142,173,0.9)' }} />
          価値推定 (critic)
        </span>
        <span>
          <i style={{ background: 'rgba(224,108,117,0.6)' }} />
          却下された提案
        </span>
      </div>
    </div>
  );
}
