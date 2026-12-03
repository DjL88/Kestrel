import { useLayoutEffect, useRef, useState } from 'react';
import type { V3Engine } from '../../contract';

/**
 * The exact picture as the engine's bitmap, drawn the moment it lands (the JPEG for the img follows later at low
 * priority), so "Exact" in the status is always the exact picture on screen.
 */
export function ExactPreview({ engine, id, seq, hidden, onDrawn }: {
  engine: V3Engine; id: string; seq: number; hidden: boolean; onDrawn?: (drawn: { id: string; width: number; height: number; seq: number }) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState<{ engine: V3Engine; id: string; seq: number } | null>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    const bitmap = seq > 0 ? engine.exactBitmap(id) : null;
    if (!canvas || !bitmap) return;
    try {
      const context = canvas.getContext('2d');
      if (!context) return;
      if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
      if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      setDrawn({ engine, id, seq });
      onDrawn?.({ id, width: bitmap.width, height: bitmap.height, seq });
    } catch { /* a bitmap already let go: the img shows the same picture */ }
  }, [engine, id, seq]);
  const showing = !hidden && drawn !== null && drawn.engine === engine && drawn.id === id && drawn.seq === seq;
  return <canvas ref={ref} className={showing ? 'v3-exact-layer is-showing' : 'v3-exact-layer'} aria-hidden="true" data-testid="v3-exact-layer" data-seq={drawn?.seq ?? 0} />;
}

