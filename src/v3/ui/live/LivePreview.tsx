/**
 * The GPU live draft over the Edit photo. While a switch, Strength or a slider moves, `draft` holds the recipe being
 * shown: it is drawn on the photo's proxy (the engine's denoised working stage) on the next animation frame, with V2's
 * WebGL edit (gpuPreview.ts). When the exact picture lands the caller clears `draft` and this canvas hides, so the
 * swap always ends on Exact. A draft never reaches the engine and makes no history.
 *
 * The proxy is asked for once the photo is edited (so the first drag already has it) and again for a new photo. Without
 * WebGL2 nothing is faked: `onAvailable(false)` lets the caller say so in words, and the exact render follows.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PhotoEdit } from '../../../core/photoEdits';
import type { V3Engine, V3Proxy } from '../../contract';
import { useV3Settings } from '../settings';
import { draftHasExactOnlyMasks, drawDraft, gpuAvailable } from './gpuPreview';

export function LivePreview({ engine, id, ready, draft, stageKey, onAvailable, onProxy }: {
  engine: V3Engine;
  id: string;
  /** The photo has a working copy (edited): the proxy can be made. */
  ready: boolean;
  draft: PhotoEdit | null;
  /** Changes when the stage changes (noise, heal): a new proxy is needed. */
  stageKey: string;
  onAvailable?: (available: boolean) => void;
  /** The proxy, when it arrives (for measures that compare the stage with the picture). */
  onProxy?: (proxy: V3Proxy | null) => void;
}) {
  const graphicsOn = useV3Settings().graphics === 'auto';
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<{ canvas: HTMLCanvasElement | null }>({ canvas: null });
  // A replacement source cannot expose pixels from an earlier photo or processing stage, even before its first draw.
  const generation = useMemo(() => ({}), [engine, id, ready, stageKey]);
  const [held, setHeld] = useState<{ generation: object; proxy: V3Proxy } | null>(null);
  const proxy = ready && held?.generation === generation ? held.proxy : null;
  const [drawn, setDrawn] = useState<{ generation: object; source: V3Proxy; draft: PhotoEdit; count: number } | null>(null);
  const latest = useRef(onAvailable);
  latest.current = onAvailable;
  const tellProxy = useRef(onProxy);
  tellProxy.current = onProxy;
  useEffect(() => { tellProxy.current?.(proxy); }, [proxy]);

  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    let owned: V3Proxy | null = null;
    void engine.proxy(id).then((next) => {
      if (!live || (next && (next.id !== id || next.stageKey !== stageKey))) {
        next?.bitmap.close?.();
        return;
      }
      owned = next;
      setHeld(next ? { generation, proxy: next } : null);
    }).catch(() => undefined);
    // The request owns its bitmap until replacement/unmount. State updaters must not close resources.
    return () => { live = false; owned?.bitmap.close?.(); };
  }, [engine, id, ready, stageKey, generation]);

  useEffect(() => {
    // Check the setting before probing a graphics context. The proxy still feeds inspection and the exact render stays independent.
    if (!graphicsOn || !draft || !proxy || !canvas.current || !gpuAvailable() || draftHasExactOnlyMasks(draft)) return undefined;
    const frame = requestAnimationFrame(() => {
      const target = canvas.current;
      if (!target) return;
      const ms = drawDraft(target, { bitmap: proxy.bitmap, width: proxy.width, height: proxy.height, alphas: proxy.maskAlphas }, draft, scratch.current);
      if (ms === null) { setDrawn(null); return; }
      try { performance.mark('v3:draft', { detail: { id, ms: Math.round(ms) } }); } catch { /* marks are optional */ }
      setDrawn((old) => ({ generation, source: proxy, draft, count: (old?.count ?? 0) + 1 }));
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, proxy, id, generation, graphicsOn]);

  const showing = Boolean(graphicsOn && draft && !draftHasExactOnlyMasks(draft) && proxy && drawn?.generation === generation && drawn.source === proxy && drawn.draft === draft);
  useEffect(() => { latest.current?.(showing); }, [showing]);
  return (
    <canvas ref={canvas} className={`v3-live-preview${showing ? ' is-showing' : ''}`} aria-hidden="true"
      data-testid="v3-live-preview" data-drawn={drawn?.count ?? 0} data-proxy={proxy ? 'yes' : 'no'} />
  );
}
