/**
 * Screen 3, Edit best. The photo comes first: the current pick large in the middle, the picks as a filmstrip under it,
 * and what the edit did with Strength, Fine-tune and Undo in the panel beside it (under it on a phone). The summary
 * sits above. Keys: left/right arrows move between picks, hold \ for before, M for the mask, + and - zoom, 0 fits,
 * Ctrl+Z / Ctrl+Shift+Z for Undo and Redo. Touch: swipe for the next pick, pinch to zoom, hold the photo for before.
 */
import { useEffect, useMemo, useState } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { EditPanel } from './EditPanel';
import { EditPicture } from './EditPicture';
import { EditSummary } from './EditSummary';
import { picksInOrder } from './filters';
import { zoomStep } from './gestures';
import { Icon } from './Icons';
import { editKeyAction, isBeforeKey } from './keys';
import { keyContext } from './keyContext';
import { PicksList } from './PicksList';
import { FIT, useZoom } from './PictureFrame';
import { T, say } from './text';

export function EditScreen({ engine, snapshot, onChoose, onExport }: {
  engine: V3Engine;
  snapshot: V3Snapshot;
  onChoose: () => void;
  onExport: () => void;
}) {
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [before, setBefore] = useState(false);
  const [showMask, setShowMask] = useState(false);
  const index = Math.max(0, picks.findIndex((photo) => photo.id === currentId));
  const current = picks[index] ?? null;
  const [zoom, setZoom] = useZoom(current?.id ?? null);

  const go = (delta: number) => {
    if (picks.length === 0) return;
    const next = picks[Math.max(0, Math.min(picks.length - 1, index + delta))];
    setCurrentId(next.id);
    setBefore(false);
  };
  const zoomBy = (direction: 1 | -1) => setZoom((now) => {
    const scale = zoomStep(now.scale, direction);
    return scale <= 1 ? FIT : { scale, pan: { x: now.pan.x * (scale / now.scale), y: now.pan.y * (scale / now.scale) } };
  });

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const action = editKeyAction(event, keyContext(event.target));
      if (!action || !current) return;
      event.preventDefault();
      switch (action.type) {
        case 'previous': go(-1); break;
        case 'next': go(1); break;
        case 'beforeDown': setBefore(true); break;
        case 'toggleMask': setShowMask((on) => !on); break;
        case 'undo': engine.undo(current.id); break;
        case 'redo': engine.redo(current.id); break;
        case 'zoomIn': zoomBy(1); break;
        case 'zoomOut': zoomBy(-1); break;
        case 'zoomFit': setZoom(FIT); break;
      }
    };
    const up = (event: KeyboardEvent) => { if (isBeforeKey(event.key)) setBefore(false); };
    const blur = () => setBefore(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  });

  if (!current) {
    return (
      <section className="v3-empty-screen">
        <Icon name="choose" size={32} />
        <p>{T.noPicks}</p>
        <button type="button" className="v3-primary" onClick={onChoose}>{T.stepChoose}</button>
      </section>
    );
  }

  const status = current.edit.status;
  // The engine's own strength, so the slider follows Undo, Redo, Reset and reopening.
  const strength = Math.round((Number.isFinite(current.edit.strength) ? current.edit.strength : 1) * 100);
  return (
    <div className="v3-edit">
      <EditSummary snapshot={snapshot} picks={picks} />
      <section className="v3-edit-main" aria-label={current.name}>
        <div className="v3-edit-bar">
          <button type="button" className="v3-button v3-quiet" onClick={() => go(-1)} disabled={index === 0}>
            <Icon name="left" /><span className="v3-wide-only">{T.previousPick}</span><span className="v3-sr-only v3-narrow-only">{T.previousPick}</span>
          </button>
          <div className="v3-edit-title">
            <h2 className="v3-edit-name">{current.name}</h2>
            <span className="v3-edit-position">{say('pickPosition', { index: index + 1, total: picks.length })}</span>
          </div>
          <button type="button" className="v3-button v3-quiet" onClick={() => go(1)} disabled={index >= picks.length - 1}>
            <span className="v3-wide-only">{T.nextPick}</span><span className="v3-sr-only v3-narrow-only">{T.nextPick}</span><Icon name="right" />
          </button>
        </div>
        <EditPicture photo={current} before={before} onBefore={setBefore} showMask={showMask} onShowMask={setShowMask}
          zoom={zoom} onZoom={setZoom} onSwipe={(direction) => go(direction === 'next' ? 1 : -1)} />
        {(status === 'none' || status === 'queued' || status === 'failed') && (
          <p><button type="button" className="v3-button" onClick={() => engine.editNow(current.id)}>{T.editNow}</button></p>
        )}
      </section>
      <PicksList picks={picks} currentId={current.id} onChoose={(id) => { setCurrentId(id); setBefore(false); }} />
      <aside className="v3-edit-side" aria-label={T.whatItDid}>
        <EditPanel engine={engine} photo={current} strength={strength} />
        <button type="button" className="v3-primary v3-wide" onClick={onExport}><Icon name="export" /><span>{T.goExport}</span></button>
        <p className="v3-keys">{T.editKeysHelp} {T.zoomKeys}</p>
      </aside>
    </div>
  );
}
