import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { V3DetailTile, V3Engine, V3PixelRect } from '../contract';
import { TILE, tileGeneration, tileRects, tileScreenRects, tilesToAsk, type Size } from './canvasView';
import type { Zoom } from './PictureFrame';

/**
 * Exact 100% tiles of the visible part, asked for once the view settles, drawn at their place in the picture. Says
 * (onCovered) whether every visible tile was successfully painted, so the words under the photo never claim detail that is not there.
 * Leaving (zooming out, Before, another photo) only stops waiting requests: the engine keeps the photo's full develop.
 */
export function DetailTiles({ hidden = false, paused = false, unedited = false, tag = '', engine, id, pixels, visible, step, seq, retry, onCovered, onCount, frameEl, frame, zoom, ratio, dpr }: {
  /** Before is held: the tiles stay mounted (so the full develop is not let go and made again) but are not shown. */
  hidden?: boolean;
  /** Not asking for tiles now (Before is held, or a new render is being made); tiles already held are kept. */
  paused?: boolean;
  /** The Before view: the same full-size develop with no edit, cached here per photo and size so toggling is instant. */
  unedited?: boolean;
  /** Part of the generation, for what `seq` does not say (the unedited picture changes with its review picture). */
  tag?: string;
  engine: V3Engine; id: string; pixels: Size; visible: V3PixelRect;
  /** Original pixels per tile pixel (canvasView.ts detailStep): 1 at 100% and closer, 2, 4… between Fit and 100%. */
  step: number;
  seq: number; retry: number; onCovered: (covered: boolean) => void;
  onCount?: (count: number) => void;
  /** The frame, its CSS size, the zoom, the CSS fit ratio and the device pixel ratio: where each tile lands on screen. */
  frameEl: HTMLElement; frame: Size; zoom: Zoom; ratio: number; dpr: number;
}) {
  // Tiles belong to an engine, photo, render, output geometry and sampling step. Another photo, a new render
  // or another step makes them unfit (a coarser step's would be enlarged), so they are read as none at once, in the same
  // render, and the request below never skips a new tile because an old one sat at the same origin.
  const generation = `${tileGeneration(id, seq, step)}|${pixels.width}x${pixels.height}${tag ? `|${tag}` : ''}`;
  const [held, setHeld] = useState<{ engine: V3Engine; generation: string; map: Map<string, { rect: V3PixelRect; bitmap: ImageBitmap }> }>(
    () => ({ engine, generation, map: new Map() }),
  );
  const edge = TILE * step;
  // The complete viewport needs exact tiles. A fixed tile limit leaves the outer part on the review picture
  // indefinitely on large or high-density displays.
  const rects = useMemo(() => tileRects(visible, pixels, edge, Number.POSITIVE_INFINITY),
    [visible.x, visible.y, visible.width, visible.height, pixels.width, pixels.height, edge]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = rects.map((r) => `${r.x},${r.y}`).join(' ');
  const origins = useMemo(() => new Set(key.split(' ')), [key]);
  const tiles = useMemo(() => new Map(held.engine === engine && held.generation === generation
    ? [...held.map].filter(([origin]) => origins.has(origin)) : []), [held, engine, generation, origins]);
  const owned = useRef(new Set<ImageBitmap>());
  const latest = useRef(held);
  const { x, y, width, height } = visible;
  useLayoutEffect(() => {
    // Retain painted tiles that touch a viewport 20% larger than the one on screen. This is a reuse
    // margin, not prefetch: neither the requested tiles nor the coverage count include offscreen work.
    const dx = width / 10, dy = height / 10;
    const prior = latest.current;
    const same = prior.engine === engine && prior.generation === generation;
    const map = new Map(same ? [...prior.map].filter(([, { rect: r }]) =>
      r.x < x + width + dx && r.x + r.width > x - dx &&
      r.y < y + height + dy && r.y + r.height > y - dy) : []);
    if (!same || map.size !== prior.map.size) {
      latest.current = { engine, generation, map };
      setHeld(latest.current);
    }
  }, [engine, generation, x, y, width, height]);
  useLayoutEffect(() => {
    let live = true;
    const wanted = tilesToAsk(rects, { generation, origins: latest.current.map }, generation);
    if (paused || !wanted.length) return undefined;
    const accept = (got: V3DetailTile[]) => {
      if (!live) {
        for (const tile of got) tile.bitmap.close();
        return;
      }
      if (!got.length) return;
      const next = new Map(latest.current.map);
      for (const tile of got) {
        const rect = wanted.find(r => r.x === tile.rect.x && r.y === tile.rect.y && r.width === tile.rect.width && r.height === tile.rect.height);
        // A received bitmap is not proof of valid detail. Closed, wrong-photo or wrong-grid replies stay on preview.
        if (tile.id !== id || !rect || tile.bitmap.width !== Math.ceil(rect.width / step) || tile.bitmap.height !== Math.ceil(rect.height / step)) {
          tile.bitmap.close();
          continue;
        }
        owned.current.add(tile.bitmap);
        next.set(`${tile.rect.x},${tile.rect.y}`, { rect: tile.rect, bitmap: tile.bitmap });
      }
      latest.current = { engine, generation, map: next };
      setHeld(latest.current);
    };
    const timer = window.setTimeout(() => {
      void engine.detailTiles(id, wanted, step, (tile) => accept([tile]), unedited ? { unedited: true } : undefined).then(accept)
        .catch(() => { /* Keep the existing preview and explicit retry after a failed detail request. */ });
    }, 160);
    return () => { live = false; window.clearTimeout(timer); };
  }, [engine, id, generation, key, retry, step, paused]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const retained = new Set([...tiles.values(), ...latest.current.map.values()].map((tile) => tile.bitmap));
    for (const bitmap of owned.current) {
      if (retained.has(bitmap)) continue;
      bitmap.close();
      owned.current.delete(bitmap);
    }
  }, [tiles]);
  useEffect(() => {
    const bitmaps = owned.current;
    return () => {
      for (const bitmap of bitmaps) bitmap.close();
      bitmaps.clear();
    };
  }, []);
  useLayoutEffect(() => () => { onCovered(false); engine.cancelDetail(id); }, [engine, id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tellCount = useRef(onCount);
  tellCount.current = onCount;
  const [painted, setPainted] = useState(0);
  const tellCovered = useRef(onCovered);
  tellCovered.current = onCovered;
  useEffect(() => () => tellCount.current?.(0), []);
  const canvas = useRef<HTMLCanvasElement>(null);
  // Drawn in screen space onto whole device pixels (tileScreenRects): at 100% each original pixel is one device pixel,
  // copied, never resampled. The canvas is moved by the frame's own fraction of a device pixel so its grid is the screen's.
  // A step tile (between Fit and 100%) holds 1/step of the original's pixels per side and lands on the same screen rectangle.
  useLayoutEffect(() => {
    const report = (count: number) => {
      setPainted(count);
      tellCount.current?.(count);
      tellCovered.current(rects.length > 0 && count === rects.length);
    };
    const element = canvas.current;
    if (!element) { report(0); return; }
    const box = frameEl.getBoundingClientRect();
    const width = Math.max(1, Math.round(frame.width * dpr)), height = Math.max(1, Math.round(frame.height * dpr));
    if (element.width !== width) element.width = width;
    if (element.height !== height) element.height = height;
    const fx = box.left * dpr - Math.floor(box.left * dpr), fy = box.top * dpr - Math.floor(box.top * dpr);
    element.style.width = `${width / dpr}px`; element.style.height = `${height / dpr}px`;
    element.style.transform = `translate(${-fx / dpr}px, ${-fy / dpr}px)`;
    const g = element.getContext('2d');
    if (!g) { report(0); return; }
    g.clearRect(0, 0, width, height);
    const placed = tileScreenRects([...tiles.values()].map((t) => t.rect), pixels, frame, zoom, ratio, dpr);
    // Past 100% the pixels are shown as pixels (inspection); below, smoothed.
    g.imageSmoothingEnabled = zoom.scale * ratio * dpr < 0.999;
    let count = 0;
    [...tiles.values()].forEach((tile, i) => {
      const r = placed[i];
      try { g.drawImage(tile.bitmap, r.x, r.y, r.width, r.height); count++; }
      catch { /* An unavailable surface cannot be reported as painted detail. */ }
    });
    report(count);
  }, [tiles, frameEl, frame.width, frame.height, zoom.scale, zoom.pan.x, zoom.pan.y, ratio, dpr, pixels.width, pixels.height]);
  return (
    <canvas ref={canvas} className="v3-detail-screen" aria-hidden="true" hidden={hidden} style={hidden ? { display: 'none' } : undefined} data-testid="v3-detail-tiles" data-count={painted} data-step={step} />
  );
}

