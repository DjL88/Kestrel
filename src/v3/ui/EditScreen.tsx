/**
 * Screen 3, Edit best: the summary, the picks with their status, the current pick's picture (hold for before, mask),
 * and what the edit did with Strength, Fine-tune and Undo. Keys: left/right arrows move between picks, hold \ for
 * before, M for the mask, Ctrl+Z / Ctrl+Shift+Z for Undo and Redo.
 */
import { useEffect, useMemo, useState } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { EditPanel } from './EditPanel';
import { EditPicture } from './EditPicture';
import { EditSummary } from './EditSummary';
import { picksInOrder } from './filters';
import { Icon } from './Icons';
import { editKeyAction, isBeforeKey } from './keys';
import { keyContext } from './keyContext';
import { PicksList } from './PicksList';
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
  // The Strength slider's position per pick (the engine keeps the recipe and its Undo history).
  const [strengths, setStrengths] = useState<ReadonlyMap<string, number>>(new Map());
  const index = Math.max(0, picks.findIndex((photo) => photo.id === currentId));
  const current = picks[index] ?? null;

  const go = (delta: number) => {
    if (picks.length === 0) return;
    const next = picks[Math.max(0, Math.min(picks.length - 1, index + delta))];
    setCurrentId(next.id);
    setBefore(false);
  };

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
        <p>{T.noPicks}</p>
        <button type="button" className="v3-primary" onClick={onChoose}>{T.stepChoose}</button>
      </section>
    );
  }

  const status = current.edit.status;
  const strength = strengths.get(current.id) ?? 100;
  return (
    <div className="v3-edit">
      <EditSummary snapshot={snapshot} picks={picks} />
      <PicksList picks={picks} currentId={current.id} onChoose={(id) => { setCurrentId(id); setBefore(false); }} />
      <section className="v3-edit-main" aria-label={current.name}>
        <div className="v3-edit-bar">
          <button type="button" className="v3-button v3-quiet" onClick={() => go(-1)} disabled={index === 0}><Icon name="left" /><span>{T.previousPick}</span></button>
          <span className="v3-edit-position">{say('pickPosition', { index: index + 1, total: picks.length })}</span>
          <button type="button" className="v3-button v3-quiet" onClick={() => go(1)} disabled={index >= picks.length - 1}><span>{T.nextPick}</span><Icon name="right" /></button>
        </div>
        <h2 className="v3-edit-name">{current.name}</h2>
        <EditPicture photo={current} before={before} onBefore={setBefore} showMask={showMask} onShowMask={setShowMask} />
        {(status === 'none' || status === 'queued' || status === 'failed') && (
          <p><button type="button" className="v3-button" onClick={() => engine.editNow(current.id)}>{T.editNow}</button></p>
        )}
      </section>
      <aside className="v3-edit-side" aria-label={T.whatItDid}>
        <EditPanel engine={engine} photo={current} strength={strength}
          onStrength={(value) => setStrengths((map) => new Map(map).set(current.id, value))} />
        <button type="button" className="v3-primary v3-wide" onClick={onExport}><Icon name="export" /><span>{T.goExport}</span></button>
        <p className="v3-keys">{T.editKeysHelp}</p>
      </aside>
    </div>
  );
}
