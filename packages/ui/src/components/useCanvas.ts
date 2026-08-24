import { useEffect, useRef } from 'react';

/**
 * Canvas that redraws on resize and whenever `deps` change, with the backing
 * store scaled for the display's pixel ratio so nothing looks soft.
 */
export function useCanvas(
  draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  height: number,
  deps: unknown[],
) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;

    const render = () => {
      const cssWidth = canvas.clientWidth || 600;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const pxWidth = Math.max(1, Math.floor(cssWidth * dpr));
      const pxHeight = Math.max(1, Math.floor(height * dpr));
      if (canvas.width !== pxWidth || canvas.height !== pxHeight) {
        canvas.width = pxWidth;
        canvas.height = pxHeight;
      }
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssWidth, height);
      drawRef.current(ctx, cssWidth, height);
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height, ...deps]);

  return ref;
}
