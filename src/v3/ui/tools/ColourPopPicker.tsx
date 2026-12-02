import { useEffect, useRef, useState } from 'react';
import { sampleColourPop } from '../../../core/colourPop';
import { moveTapPoint, TAP_POINT_START } from '../canvasTools';
import { usePictureSample } from '../live/sample';
import { say, T } from '../text';
import { CanvasLayer } from './CanvasLayer';

export function ColourPopPicker({ url, onPick, onCancel }: { url: string; onPick: (hue: number) => void; onCancel: () => void }) {
  const image = usePictureSample(url);
  const [point, setPoint] = useState<{ x: number; y: number }>(TAP_POINT_START);
  const [neutral, setNeutral] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const stroke = useRef<{ id: number; x: number; y: number } | null>(null);
  useEffect(() => { button.current?.focus(); }, []);
  const read = (x: number, y: number) => {
    if (!image) return;
    const hue = sampleColourPop(image, x, y);
    setNeutral(hue === null);
    if (hue !== null) onPick(hue);
  };
  const position = say('maskTapPoint', { x: Math.round(point.x * 100), y: Math.round(point.y * 100) });
  return (
    <div onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); }
    }}>
      <p className="v3-tool-hint">{T.maskPopPickHint}</p>
      <div className="v3-tool-row">
        <button type="button" ref={button} className="v3-button v3-small" data-testid="v3-pop-pick-point"
          aria-disabled={!image} onClick={() => read(point.x, point.y)} onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            const next = moveTapPoint(point, event.key, event.shiftKey);
            if (!next) return;
            event.preventDefault();
            event.stopPropagation();
            setPoint(next);
          }}>{T.maskPopPickPoint}</button>
        <button type="button" className="v3-button v3-small" onClick={onCancel}>{T.cancel}</button>
      </div>
      <p role="status" aria-live="polite" data-testid="v3-pop-pick-status">{neutral ? T.maskPopPickNeutral : position}</p>
      <CanvasLayer testId="v3-pop-eyedropper">
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto', cursor: 'crosshair', touchAction: 'none' }}
          data-testid="v3-pop-pick-surface"
          onPointerDown={(event) => {
            event.stopPropagation();
            if (!event.isPrimary) { stroke.current = null; return; }
            if (event.button !== 0) return;
            stroke.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture?.(event.pointerId);
          }}
          onPointerUp={(event) => {
            event.stopPropagation();
            const start = stroke.current;
            stroke.current = null;
            if (!start || start.id !== event.pointerId || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) return;
            const box = event.currentTarget.getBoundingClientRect();
            if (box.width && box.height) read((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
          }}
          onPointerCancel={() => { stroke.current = null; }}
          onClick={(event) => event.stopPropagation()}>
          <img src={url} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'fill', pointerEvents: 'none' }} />
          <span style={{ position: 'absolute', left: `${point.x * 100}%`, top: `${point.y * 100}%`, width: 18, height: 18, borderRadius: '50%',
            transform: 'translate(-50%, -50%)', border: '2px solid white', boxShadow: '0 0 0 1px black', pointerEvents: 'none' }} />
        </div>
      </CanvasLayer>
    </div>
  );
}
