/**
 * The Masks tab's use of the photo: what a drag or a tap on the photo does while an area is being placed or painted.
 * It goes through the canvas's pen hook (input/pen.ts via EditPicture's PhotoPen), so:
 * - a pen paints (pressure sets the brush size), a hovering pen shows the brush outline, a resting palm is ignored and
 *   a finger still moves and zooms the photo;
 * - the mouse paints too while a brush, gradient, oval or tap is active (Space + drag still moves the photo);
 * - the eraser end or barrel button of a pen erases.
 * Each finished stroke, drag or tap is handed back once (one Undo step for the caller).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pressureFromFeel } from '../adjustLogic';
import type { PhotoPen, PhotoPenPoint } from '../editTabSlots';
import { contentScreenWidth } from './CanvasLayer';

export type PlaceMode = 'brush' | 'gradient' | 'oval' | 'tap';

interface MaskPenTarget {
  /** Stable while working on this framed photo and mask; not the identity of a freshly rendered callback. */
  key: string;
  complete: (result: PenResult) => void;
}

export interface StrokePoint { x: number; y: number; pressure: number }

export interface PenResult {
  mode: PlaceMode;
  points: StrokePoint[];
  erase: boolean;
  isPen: boolean;
  /** How long the press lasted, ms (a long press on a tap takes that part away). */
  heldMs: number;
}

/**
 * Routes the photo's pen and mouse to the Masks tab while `mode` is set. `sizePct` is the brush diameter in % of the
 * photo's width. Returns the stroke being drawn, for the live outline.
 */
export function useMaskPen(setPen: (pen: PhotoPen | null) => void, mode: PlaceMode | null, sizePct: number, erase: boolean,
  target: MaskPenTarget): { points: { x: number; y: number }[]; erase: boolean } | null {
  const [live, setLive] = useState<{ points: { x: number; y: number }[]; erase: boolean } | null>(null);
  const points = useRef<StrokePoint[]>([]);
  const owner = useRef<{ key: string; mode: PlaceMode } | null>(null);
  const state = useRef({ sizePct, erase, target, mode, pen: false, erasing: false, startedAt: 0 });
  state.current = { ...state.current, sizePct, erase, target, mode };
  useLayoutEffect(() => {
    owner.current = null;
    points.current = [];
    setLive(null);
  }, [target.key, mode]);
  const ownsStroke = () => owner.current?.key === state.current.target.key && owner.current.mode === state.current.mode;
  useEffect(() => {
    if (!mode) { setPen(null); return undefined; }
    const setSize = () => ({ size: Math.max(4, (state.current.sizePct / 100) * contentScreenWidth()), flow: 1 });
    const point = (p: PhotoPenPoint): StrokePoint => ({ x: p.fx, y: p.fy, pressure: p.kind === 'pen' ? pressureFromFeel(p.feel.size, setSize().size) : 0.5 });
    setPen({
      brush: setSize,
      mousePaints: true,
      onStrokeStart: (p) => {
        const { target, mode } = state.current;
        if (!mode) return;
        owner.current = { key: target.key, mode };
        points.current = [point(p)];
        state.current.pen = p.kind === 'pen';
        state.current.startedAt = Date.now();
        state.current.erasing = state.current.erase || p.erase;
        setLive({ points: points.current.map(({ x, y }) => ({ x, y })), erase: state.current.erasing });
      },
      onStrokeMove: (p) => {
        if (!ownsStroke() || !points.current.length) return;
        const next = point(p);
        const last = points.current[points.current.length - 1];
        if (Math.hypot(next.x - last.x, next.y - last.y) < 0.002) return;
        points.current.push(next);
        if (state.current.mode !== 'brush') points.current = [points.current[0], next];
        setLive({ points: points.current.map(({ x, y }) => ({ x, y })), erase: state.current.erasing });
      },
      onStrokeEnd: (p) => {
        const complete = ownsStroke() ? owner.current : null;
        owner.current = null;
        if (p && complete && points.current.length) points.current.push(point(p));
        const done = points.current;
        points.current = [];
        setLive(null);
        if (!p || !complete || !done.length) return;
        state.current.target.complete({ mode: complete.mode, points: done, erase: state.current.erasing, isPen: state.current.pen, heldMs: Date.now() - state.current.startedAt });
      },
    });
    return () => setPen(null);
  }, [mode, setPen]);
  return live;
}
