/**
 * "Edit my best": how many (5 to 50, never more than there are measured photos; it starts at the engine's suggestion),
 * then one primary button, "Edit 50 picks", that picks with variety, starts the edits (or, with Auto edit all off, none:
 * edit by hand) and opens Edit. The person's choices (keeps, stars, the camera's own ratings) go in first; a short line
 * says how many. On a computer it is one slim row under the grid (56 px at most); on a phone the stepper, the Auto edit
 * all tick box and the button sit in the thumb row above the tab bar.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { V3Engine, V3Snapshot } from '../contract';
import { choiceSummary } from './filters';
import { clampCount } from './format';
import { Icon } from './Icons';
import { PlacePrimary } from './shellContext';
import { updateSettings, useV3Settings } from './settings';
import { T, editPicksLabel, num, say } from './text';

export const PICK_MIN = 5;
export const PICK_MAX = 50;

/** The stepper's range for a shoot: 5 to 50, never more than the measured photos not set aside. */
export function pickRange(measured: number): { low: number; high: number } {
  return { low: Math.min(PICK_MIN, measured), high: Math.min(PICK_MAX, measured) };
}

export function PickBar({ engine, snapshot, onEdit, phone }: { engine: V3Engine; snapshot: V3Snapshot; onEdit: () => void; phone: boolean }) {
  const id = useId();
  // Messages wait above this bar, never over its stepper and switches (shell.css): it says its height to the shell.
  const barRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = barRef.current;
    const shell = bar?.closest<HTMLElement>('.v3-shell');
    if (!bar || !shell || typeof ResizeObserver === 'undefined') return undefined;
    const say = () => shell.style.setProperty('--v3-pickbar-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    say();
    const watch = new ResizeObserver(say);
    watch.observe(bar);
    return () => { watch.disconnect(); shell.style.removeProperty('--v3-pickbar-height'); };
  }, [phone]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [spreadBursts, setSpreadBursts] = useState(true);
  const [spreadScenes, setSpreadScenes] = useState(true);
  const measured = snapshot.photos.reduce((sum, photo) => sum + (photo.measures && photo.decision !== 'reject' ? 1 : 0), 0);
  const { low, high } = pickRange(measured);
  const count = clampCount(chosen ?? engine.suggestedCount(), low, high);
  const choices = choiceSummary(snapshot.photos);
  // [best-raw-pairs] How "302 best" becomes "Edit 50": a few of the Best, chosen with variety across bursts and scenes.
  const best = snapshot.photos.reduce((sum, photo) => sum + (photo.tier === 'best' ? 1 : 0), 0);
  const bestOf = best > count ? say('chBestOfHint', { count, best }) : null;

  const { autoEditAll } = useV3Settings();

  const start = () => {
    if (count <= 0) return;
    engine.pick({ count, spreadBursts, spreadScenes });
    // Auto edit all: the batch edits every pick in the background. Off: edit by hand, Auto one button per photo.
    engine.editPicks({ auto: autoEditAll });
    onEdit();
  };
  const autoAll = (
    <label className="v3-check v3-auto-all" title={T.chTipAutoAll}>
      <input type="checkbox" checked={autoEditAll} data-testid="v3-auto-edit-all"
        onChange={(e) => { const on = e.currentTarget.checked; updateSettings((now) => ({ ...now, autoEditAll: on })); }} />
      {/* V2's Auto-pilot drawing (Icons.tsx), beside the words; the tick box says whether it is on. */}
      <Icon name="modeAutopilot" /><span>{T.chAutoAll}</span>
    </label>
  );
  const step = (by: number) => setChosen(clampCount(count + by, low, high));

  const stepper = (
    <div className="v3-stepper" role="group" aria-label={T.chHowMany}>
      <button type="button" className="v3-button v3-stepper-button" onClick={() => step(-1)} disabled={count <= low}
        aria-label={T.chFewer} title={T.chTipFewer} aria-controls={`${id}-count`}><span aria-hidden="true">−</span></button>
      <output id={`${id}-count`} className="v3-count" aria-live="polite" aria-label={`${T.chHowMany}: ${num(count)}`}>{num(count)}</output>
      <button type="button" className="v3-button v3-stepper-button" onClick={() => step(1)} disabled={count >= high}
        aria-label={T.chMoreCount} title={T.chTipMoreCount} aria-controls={`${id}-count`}><span aria-hidden="true">+</span></button>
    </div>
  );
  const primary = (
    <button type="button" className="v3-primary v3-edit-best" disabled={count <= 0} onClick={start} title={T.chTipEditBest} data-testid="v3-edit-best">
      <span>{editPicksLabel(count)}</span><Icon name="right" size={18} />
    </button>
  );

  if (phone) {
    return (
      <PlacePrimary>
        <div className="v3-choose-thumbrow" data-testid="v3-pick-thumb" title={bestOf ?? undefined}>{stepper}{autoAll}{primary}</div>
      </PlacePrimary>
    );
  }

  return (
    <footer ref={barRef} className="v3-pickbar" aria-labelledby={`${id}-title`} data-testid="v3-pickbar">
      <h2 id={`${id}-title`} className="v3-pickbar-title" title={T.chTipEditBest}>{T.chEditMyBest}</h2>
      {stepper}
      {bestOf && <p className="v3-muted v3-pickbar-hint" title={bestOf} data-testid="v3-best-of">{bestOf}</p>}
      <label className="v3-check" title={T.chTipOnePerBurst}><input type="checkbox" checked={spreadBursts} onChange={(e) => setSpreadBursts(e.currentTarget.checked)} /><span>{T.chOnePerBurst}</span></label>
      <label className="v3-check" title={T.chTipSpread}><input type="checkbox" checked={spreadScenes} onChange={(e) => setSpreadScenes(e.currentTarget.checked)} /><span>{T.chSpread}</span></label>
      <p className="v3-muted v3-pickbar-hint" title={measured === 0 ? T.noPhotosToPick : choices.total > 0 ? say('chChoicesFirst', { count: choices.total, here: choices.here, camera: choices.camera }) : T.chChoicesFirstNone}>
        {measured === 0 ? T.noPhotosToPick
          : choices.total > 0 ? say('chChoicesFirst', { count: choices.total, here: choices.here, camera: choices.camera }) : T.chChoicesFirstNone}
      </p>
      {autoAll}
      {primary}
    </footer>
  );
}
