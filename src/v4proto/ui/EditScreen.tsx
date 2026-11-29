/**
 * Edit: the photo as large as the screen allows, one overlay at a time, the one helper (Suggestions), Adjust (one
 * group open at a time) and Undo. Keys: ← → move between picks, hold \ for before, Ctrl+Z / Ctrl+Shift+Z.
 * Focus mode hides the pick list and the summary, leaving the photo and the current step.
 */
import { useEffect, useMemo, useState } from 'react';
import type { V3Engine, V3Snapshot } from '../../v3/contract';
import type { VisionMode } from '../../core/colourVision';
import { findConfusions } from '../../core/colourVision';
import { suggest } from '../../core/helperSuggestions';
import { picksInOrder } from '../../v3/ui/filters';
import { editKeyAction, isBeforeKey } from '../../v3/ui/keys';
import { keyContext } from '../../v3/ui/keyContext';
import { PicksList } from '../../v3/ui/PicksList';
import { AdjustPanel } from './AdjustPanel';
import { HelperPanel } from './HelperPanel';
import { OVERLAYS, OverlayCanvas, overlayLegend, type OverlayKind } from './Overlays';
import { useLook } from './useLook';

export function EditScreen({ engine, snapshot, vision, focus, onChoose, onExport }: {
  engine: V3Engine;
  snapshot: V3Snapshot;
  vision: VisionMode;
  focus: boolean;
  onChoose: () => void;
  onExport: () => void;
}) {
  const picks = useMemo(() => picksInOrder(snapshot.photos), [snapshot.photos]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [before, setBefore] = useState(false);
  const [overlay, setOverlay] = useState<OverlayKind>('none');
  const [setAside, setSetAside] = useState<Record<string, string[]>>({});
  const [applied, setApplied] = useState<Record<string, string | null>>({});
  const index = Math.max(0, picks.findIndex((photo) => photo.id === currentId));
  const current = picks[index] ?? null;
  const measured = useLook(current);

  const confusions = useMemo(() => (measured && vision !== 'off' ? findConfusions(measured.patches, vision) : []), [measured, vision]);
  const suggestions = useMemo(() => {
    if (!measured || !current?.edit.recipe) return [];
    return suggest({ look: measured.look, recipe: current.edit.recipe, iso: current.exif.iso, noise: current.measures?.noise ?? null, vision, confusions,
      blueShare: measured.patches.filter((p) => p.family === 'blue' || p.family === 'teal').reduce((sum, p) => sum + p.share, 0) });
  }, [measured, current, vision, confusions]);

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
        case 'toggleMask': setOverlay((o) => (o === 'none' ? 'focus' : 'none')); break;
        case 'undo': engine.undo(current.id); break;
        case 'redo': engine.redo(current.id); break;
      }
    };
    const up = (event: KeyboardEvent) => { if (isBeforeKey(event.key)) setBefore(false); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  });

  if (!current) {
    return (
      <section className="v3-empty-screen">
        <p>No picks yet. Choose some photos first.</p>
        <button type="button" className="v3-primary" onClick={onChoose}>Choose</button>
      </section>
    );
  }

  const edit = current.edit;
  const shown = before ? (edit.beforeUrl ?? edit.afterUrl) : edit.afterUrl;
  const picture = shown ?? current.thumbUrl;
  const ready = edit.status === 'ready' || edit.status === 'left-as-shot';
  const working = edit.status === 'queued' || edit.status === 'developing' || edit.status === 'editing';
  const legend = overlayLegend(overlay, measured, confusions[0] ?? null, vision !== 'off');

  return (
    <div className={`v3-edit v4-edit${focus ? ' v4-edit-focus' : ''}`}>
      {!focus && <PicksList picks={picks} currentId={current.id} onChoose={(id) => { setCurrentId(id); setBefore(false); }} />}
      <section className="v3-edit-main" aria-label={current.name}>
        <div className="v3-edit-bar">
          <button type="button" className="v3-button v3-quiet" onClick={() => go(-1)} disabled={index === 0}>← Previous</button>
          <span className="v3-edit-position">Photo {index + 1} of {picks.length} · {current.name}</span>
          <button type="button" className="v3-button v3-quiet" onClick={() => go(1)} disabled={index >= picks.length - 1}>Next →</button>
        </div>
        <div className="v3-picture-frame v4-frame">
          {picture ? (
            <span className="v4-picture">
              <img src={picture} alt={current.name} draggable={false} className="v4-photo" />
              {!before && <OverlayCanvas kind={overlay} measured={measured} confusion={confusions[0] ?? null} />}
            </span>
          ) : <span className="v3-muted">No preview yet.</span>}
          {edit.afterUrl && <span className="v3-picture-label">{before ? 'Before' : 'After'}</span>}
          {working && <span className="v3-picture-working"><span>{edit.status === 'developing' ? 'Developing from the RAW sensor data.' : edit.status === 'editing' ? 'Working out the edit.' : 'Waiting its turn.'}</span></span>}
        </div>
        <div className="v3-picture-tools">
          <button type="button" className="v3-button" aria-pressed={before} disabled={!edit.afterUrl}
            onPointerDown={() => setBefore(true)} onPointerUp={() => setBefore(false)} onPointerLeave={() => setBefore(false)}
            onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setBefore(true); } }}
            onKeyUp={() => setBefore(false)}>Hold for before (\)</button>
          <fieldset className="v4-segmented" aria-label="Overlay">
            <legend className="v3-sr-only">Overlay</legend>
            {OVERLAYS.map((o) => (
              <label key={o.kind} className={overlay === o.kind ? 'is-on' : undefined}>
                <input type="radio" name="v4-overlay" value={o.kind} checked={overlay === o.kind} onChange={() => setOverlay(o.kind)} />
                <span>{o.label}</span>
              </label>
            ))}
          </fieldset>
        </div>
        {legend && <p className="v4-legend" data-testid="v4-legend">{legend}</p>}
        <p className="v4-source">
          {ready ? (edit.fromSensor ? `Developed from RAW · 16-bit${edit.pixels ? ` · ${edit.pixels.width.toLocaleString('en-GB')} × ${edit.pixels.height.toLocaleString('en-GB')}` : ''}`
            : current.kind === 'raw' ? 'Embedded preview only (the RAW could not be developed in this browser).' : `From the ${current.kind.toUpperCase()} file · 8-bit`) : ''}
        </p>
        {(edit.status === 'none' || edit.status === 'failed') && (
          <p><button type="button" className="v3-button" onClick={() => engine.editNow(current.id)}>Edit this photo now</button></p>
        )}
      </section>
      <aside className="v3-edit-side">
        <HelperPanel
          engine={engine}
          photo={current}
          all={suggestions}
          setAside={new Set(setAside[current.id] ?? [])}
          onSetAside={(id) => setSetAside((all) => ({ ...all, [current.id]: [...(all[current.id] ?? []), id] }))}
          applied={applied[current.id] ?? null}
          onApplied={(id) => setApplied((all) => ({ ...all, [current.id]: id }))}
          measuring={ready && !measured}
        />
        <AdjustPanel engine={engine} photo={current} />
        <div className="v3-row v3-history">
          <button type="button" className="v3-button" disabled={!ready} onClick={() => engine.undo(current.id)}>Undo</button>
          <button type="button" className="v3-button" disabled={!ready} onClick={() => engine.redo(current.id)}>Redo</button>
          <button type="button" className="v3-button v3-quiet" disabled={!ready} onClick={() => engine.resetEdit(current.id)}>Back to original</button>
        </div>
        <button type="button" className="v3-primary v3-wide" onClick={onExport}>Next: Export</button>
      </aside>
    </div>
  );
}
