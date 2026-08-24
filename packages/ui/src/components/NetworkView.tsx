import { useCanvas } from './useCanvas';

export interface NetworkViewProps {
  /** Observation vector fed to the policy net. */
  observation: number[];
  hidden: number[];
  probs: number[];
  labels: string[];
  pixelHeight?: number;
}

/**
 * Live view of the policy network: observation on the left, tanh hidden layer
 * in the middle, action probabilities on the right. Edge brightness is the
 * product of the two activations it connects, so you can watch which features
 * are driving which mutation.
 */
export function NetworkView({
  observation,
  hidden,
  probs,
  labels,
  pixelHeight = 210,
}: NetworkViewProps) {
  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0f';
      ctx.fillRect(0, 0, w, h);

      if (hidden.length === 0 || probs.length === 0) {
        ctx.fillStyle = '#4b5565';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('世代を進めるとネットワークの活性が表示されます', w / 2, h / 2);
        return;
      }

      const pad = 14;
      const colX = [pad + 8, w * 0.46, w - pad - 96];
      const layout = (values: number[], x: number) =>
        values.map((v, i) => ({
          x,
          y: pad + ((i + 0.5) / values.length) * (h - pad * 2),
          v,
        }));

      const obs = layout(observation, colX[0]);
      const hid = layout(hidden, colX[1]);
      // Only the strongest actions are worth drawing.
      const top = probs
        .map((p, i) => ({ p, i }))
        .sort((a, b) => b.p - a.p)
        .slice(0, 12);
      const act = top.map((t, i) => ({
        x: colX[2],
        y: pad + ((i + 0.5) / top.length) * (h - pad * 2),
        v: t.p,
        label: labels[t.i] ?? `a${t.i}`,
      }));

      // --- edges ---
      for (const a of obs) {
        for (const b of hid) {
          const strength = Math.abs(a.v) * Math.abs(b.v);
          if (strength < 0.18) continue;
          ctx.strokeStyle = `rgba(97,175,239,${Math.min(0.3, strength * 0.28)})`;
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
      const maxP = Math.max(...act.map((a) => a.v), 1e-6);
      for (const b of hid) {
        for (const c of act) {
          const strength = Math.abs(b.v) * (c.v / maxP);
          if (strength < 0.22) continue;
          ctx.strokeStyle = `rgba(216,166,87,${Math.min(0.34, strength * 0.34)})`;
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
        }
      }

      // --- nodes ---
      const node = (x: number, y: number, v: number, color: [number, number, number]) => {
        const m = Math.min(1, Math.abs(v));
        ctx.fillStyle = `rgba(${color[0]},${color[1]},${color[2]},${0.25 + m * 0.75})`;
        ctx.beginPath();
        ctx.arc(x, y, 2.6 + m * 3.4, 0, Math.PI * 2);
        ctx.fill();
      };
      for (const a of obs) node(a.x, a.y, a.v, [97, 175, 239]);
      for (const b of hid) node(b.x, b.y, b.v, [180, 142, 173]);
      for (const c of act) node(c.x, c.y, c.v / maxP, [216, 166, 87]);

      // --- action labels + probability bars ---
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'left';
      for (const c of act) {
        const bar = (c.v / maxP) * 34;
        ctx.fillStyle = 'rgba(216,166,87,0.35)';
        ctx.fillRect(c.x + 8, c.y - 3.5, bar, 7);
        ctx.fillStyle = '#98a2b3';
        ctx.fillText(`${c.label} ${(c.v * 100).toFixed(1)}%`, c.x + 46, c.y + 3);
      }

      ctx.fillStyle = '#4b5565';
      ctx.font = '9px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('observation', colX[0], h - 3);
      ctx.fillText('hidden (tanh)', colX[1], h - 3);
      ctx.textAlign = 'left';
      ctx.fillText('action π', colX[2] - 10, h - 3);
    },
    pixelHeight,
    [observation.join(','), hidden.join(','), probs.join(','), labels.length],
  );

  return <canvas ref={ref} />;
}
