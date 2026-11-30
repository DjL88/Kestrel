/**
 * Check focus at 100% (Z): a 1:1 crop of the camera's own full-size preview (or the picture file itself) round the
 * camera's focus point, else the found subject, else the middle, said plainly. One picture pixel is one screen pixel
 * (the device pixel ratio is taken into account), so this is the real 100%, before any editing, and labelled so. A RAW
 * with no full-size preview inside says so and points to Edit, where 100% comes from the develop.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { V3Engine, V3FocusCrop, V3Photo } from '../contract';
import { Icon } from './Icons';
import { T } from './text';

type State = { kind: 'loading' } | { kind: 'none' } | { kind: 'ready'; crop: V3FocusCrop };

// 'requested' never happens here (no centre is asked for); it would read as the middle, never as the subject.
const CENTRED: Record<V3FocusCrop['centredOn'], 'chFocusOnPoint' | 'chFocusOnSubject' | 'chFocusOnCentre'> = {
  'focus-point': 'chFocusOnPoint', subject: 'chFocusOnSubject', centre: 'chFocusOnCentre', requested: 'chFocusOnCentre',
};

export function FocusCheck({ engine, photo, onClose }: { engine: V3Engine; photo: V3Photo; onClose: () => void }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const canvas = useRef<HTMLCanvasElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    let shown: V3FocusCrop | null = null;
    setState({ kind: 'loading' });
    const started = performance.now();
    engine.focusCrop(photo.id).then((crop) => {
      if (!live) { crop?.bitmap.close(); return; }
      shown = crop;
      setState(crop ? { kind: 'ready', crop } : { kind: 'none' });
      try { performance.mark('v3:focus-check', { detail: { id: photo.id, ms: Math.round(performance.now() - started), found: Boolean(crop) } }); } catch { /* old browsers */ }
    }).catch(() => { if (live) setState({ kind: 'none' }); });
    return () => { live = false; shown?.bitmap.close(); };
  }, [engine, photo.id]);

  useLayoutEffect(() => {
    if (state.kind !== 'ready' || !canvas.current) return;
    const { bitmap } = state.crop;
    const element = canvas.current;
    element.width = bitmap.width;
    element.height = bitmap.height;
    const ratio = window.devicePixelRatio || 1;
    element.style.width = `${bitmap.width / ratio}px`;
    element.style.height = `${bitmap.height / ratio}px`;
    element.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [state]);

  useEffect(() => { panel.current?.focus({ preventScroll: true }); }, []);

  const source = state.kind === 'ready' ? (state.crop.source === 'embedded' ? T.chFocusEmbedded : T.chFocusFile) : null;
  return (
    <div ref={panel} className="v3-focus" role="region" aria-label={`${T.chFocusTitle}: ${photo.name}`} tabIndex={-1} data-testid="v3-focus-check">
      <div className="v3-focus-bar">
        <h2 className="v3-focus-title">{T.chFocusTitle}</h2>
        <span className="v3-focus-name">{photo.name}</span>
        <button type="button" className="v3-button" onClick={onClose}><Icon name="left" /><span>{T.chClose}</span><kbd>Esc</kbd></button>
      </div>
      {/* The words sit beside the picture, never on it. */}
      <p className="v3-focus-label" data-testid="v3-focus-label" aria-live="polite">
        {state.kind === 'loading' && T.chFocusLoading}
        {state.kind === 'none' && T.chFocusNone}
        {state.kind === 'ready' && <><strong>{source}</strong><span> · {T[CENTRED[state.crop.centredOn]]}</span></>}
      </p>
      <div className="v3-focus-stage">
        {state.kind === 'ready' && <canvas ref={canvas} role="img" aria-label={`${source}: ${photo.name}`} data-testid="v3-focus-canvas" />}
      </div>
    </div>
  );
}
