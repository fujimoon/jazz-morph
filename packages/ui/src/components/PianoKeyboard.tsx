import { midiToName } from '@jazz-morph/core';
import { useCanvas } from './useCanvas';

const WHITE_PCS = new Set([0, 2, 4, 5, 7, 9, 11]);

export interface PianoKeyboardProps {
  /** MIDI numbers currently sounding. */
  active: number[];
  lowest?: number;
  highest?: number;
  height?: number;
  onKeyDown?: (pitch: number) => void;
}

function isWhite(pitch: number): boolean {
  return WHITE_PCS.has(((pitch % 12) + 12) % 12);
}

/**
 * An 88-key keyboard drawn on canvas. Redraws whenever the active set changes,
 * which the transport pushes on every animation frame during playback.
 */
export function PianoKeyboard({
  active,
  lowest = 21,
  highest = 108,
  height = 108,
  onKeyDown,
}: PianoKeyboardProps) {
  const activeSet = new Set(active);
  // Keep the geometry in a ref-free closure so clicks can reuse it.
  const whites: number[] = [];
  for (let p = lowest; p <= highest; p++) if (isWhite(p)) whites.push(p);

  const hit = (x: number, y: number, w: number, h: number): number | null => {
    const whiteW = w / whites.length;
    const blackW = whiteW * 0.62;
    const blackH = h * 0.62;
    if (y <= blackH) {
      for (let p = lowest; p <= highest; p++) {
        if (isWhite(p)) continue;
        const leftWhite = whites.filter((q) => q < p).length;
        const bx = leftWhite * whiteW - blackW / 2;
        if (x >= bx && x <= bx + blackW) return p;
      }
    }
    const i = Math.floor(x / whiteW);
    return whites[Math.max(0, Math.min(whites.length - 1, i))] ?? null;
  };

  const ref = useCanvas(
    (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0f';
      ctx.fillRect(0, 0, w, h);

      const whiteW = w / whites.length;

      // --- white keys ---
      for (let i = 0; i < whites.length; i++) {
        const pitch = whites[i];
        const on = activeSet.has(pitch);
        const x = i * whiteW;
        ctx.fillStyle = on ? '#d8a657' : '#efece4';
        ctx.fillRect(x, 0, whiteW - 0.7, h);
        if (on) {
          const grad = ctx.createLinearGradient(0, 0, 0, h);
          grad.addColorStop(0, 'rgba(255, 232, 176, 0.95)');
          grad.addColorStop(1, 'rgba(216, 166, 87, 0.9)');
          ctx.fillStyle = grad;
          ctx.fillRect(x, 0, whiteW - 0.7, h);
        }
        ctx.strokeStyle = '#b8b3a5';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(x + 0.3, 0.3, whiteW - 1.3, h - 0.6);

        // Octave labels on every C.
        if (pitch % 12 === 0 && whiteW > 9) {
          ctx.fillStyle = on ? '#3a2a0c' : '#8b8578';
          ctx.font = `${Math.min(9, whiteW * 0.7)}px ui-monospace, monospace`;
          ctx.textAlign = 'center';
          ctx.fillText(midiToName(pitch), x + whiteW / 2, h - 5);
        }
      }

      // --- black keys, drawn on top ---
      const blackW = whiteW * 0.62;
      const blackH = h * 0.62;
      for (let p = lowest; p <= highest; p++) {
        if (isWhite(p)) continue;
        const leftWhite = whites.filter((q) => q < p).length;
        const x = leftWhite * whiteW - blackW / 2;
        const on = activeSet.has(p);
        ctx.fillStyle = on ? '#e8b768' : '#15181e';
        ctx.fillRect(x, 0, blackW, blackH);
        ctx.strokeStyle = '#000';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(x + 0.3, 0.3, blackW - 0.6, blackH - 0.3);
        if (on) {
          ctx.fillStyle = 'rgba(255, 240, 200, 0.55)';
          ctx.fillRect(x, blackH - 5, blackW, 5);
        }
      }
    },
    height,
    [active.join(','), lowest, highest],
  );

  return (
    <div className="keyboard-wrap">
      <canvas
        ref={ref}
        className={onKeyDown ? 'clickable' : undefined}
        onPointerDown={
          onKeyDown
            ? (e) => {
                const canvas = e.currentTarget;
                const rect = canvas.getBoundingClientRect();
                const pitch = hit(
                  e.clientX - rect.left,
                  e.clientY - rect.top,
                  rect.width,
                  rect.height,
                );
                if (pitch !== null) onKeyDown(pitch);
              }
            : undefined
        }
      />
    </div>
  );
}
