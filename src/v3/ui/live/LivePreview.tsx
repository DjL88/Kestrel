/**
 * The GPU live draft over the Edit photo. While a switch, Strength or a slider moves, `draft` holds the recipe being
 * shown: it is drawn on the photo's proxy (the engine's denoised working stage) on the next animation frame, with V2's
 * WebGL edit (gpuPreview.ts). When the exact picture lands the caller clears `draft` and this canvas hides, so the
 * swap always ends on Exact. A draft never reaches the engine and makes no history.
 *
 * The proxy is asked for once the photo is edited (so the first drag already has it) and again for a new photo. Without
 * WebGL2 nothing is faked: `onAvailable(false)` lets the caller say so in words, and the exact render follows.
 */
import { useEffect, useRef, useState } from 'react';
import type { PhotoEdit } from '../../../core/photoEdits';
import type { V3Engine, V3Proxy } from '../../contract';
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<{ canvas: HTMLCanvasElement | null }>({ canvas: null });
  const [proxy, setProxy] = useState<V3Proxy | null>(null);
  const [drawn, setDrawn] = useState(0);
  const latest = useRef(onAvailable);
  latest.current = onAvailable;
  const tellProxy = useRef(onProxy);
  tellProxy.current = onProxy;
  useEffect(() => { tellProxy.current?.(proxy && proxy.id === id ? proxy : null); }, [proxy, id]);

  useEffect(() => {
    if (!ready) return undefined;
    let live = true;
    void engine.proxy(id).then((next) => {
      if (!live) { next?.bitmap.close?.(); return; }
      setProxy((old) => { if (old && old !== next) old.bitmap.close?.(); return next; });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [engine, id, ready, stageKey]);

  useEffect(() => () => setProxy((old) => { old?.bitmap.close?.(); return null; }), [id]);

  useEffect(() => {
    if (!draft) return undefined;
    if (!gpuAvailable()) { latest.current?.(false); return undefined; }
    const source = proxy && proxy.id === id ? proxy : null;
    if (!source || !canvas.current) return undefined;
    const frame = requestAnimationFrame(() => {
      const target = canvas.current;
      if (!target) return;
      const ms = drawDraft(target, { bitmap: source.bitmap, width: source.width, height: source.height, alphas: source.maskAlphas }, draft, scratch.current);
      latest.current?.(ms !== null);
      if (ms !== null) {
        try { performance.mark('v3:draft', { detail: { id, ms: Math.round(ms) } }); } catch { /* marks are optional */ }
        setDrawn((n) => n + 1);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, proxy, id]);

  const showing = Boolean(draft && !draftHasExactOnlyMasks(draft) && proxy && proxy.id === id && drawn > 0);
  return (
    <canvas ref={canvas} className={`v3-live-preview${showing ? ' is-showing' : ''}`} aria-hidden="true"
      data-testid="v3-live-preview" data-drawn={drawn} data-proxy={proxy && proxy.id === id ? 'yes' : 'no'} />
  );
}
