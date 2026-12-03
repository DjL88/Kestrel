/**
 * Spot heal: click or tap a spot on the photo (a pen or the mouse; a finger still moves the photo), or "Add spot in
 * centre" and move it with the arrows or the number fields. The place it copies from is found by the classical search in
 * src/core/heal.ts (`findHealSources`), measured on the picture on screen; "Next source" tries the next one. Nothing is
 * generated: pixels are copied from this photo. The GPU preview does not draw heal, so the status says the exact picture
 * comes in a moment. Each spot added, moved, re-sourced or removed is one Undo step (`engine.setHeal`).
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { DEFAULT_HEAL_RADIUS, MAX_HEAL_RADIUS, MAX_HEAL_SPOTS, MIN_HEAL_RADIUS, findHealSources, type HealSource, type HealSpot } from '../../../core/heal';
import type { EditTabSlotProps } from '../editTabSlots';
import { usePictureSample } from '../live/sample';
import { T, say } from '../text';
import { moveHealSpot, newHealSpot, nudgeHealSpot, sizedHealSpot, withSource } from '../toolsLogic';
import { NumberField, ToolFrame, useTip } from './toolKit';
import { CanvasLayer, contentScreenWidth } from './CanvasLayer';

const pct1 = (v: number) => Math.round(v * 1000) / 10;
let made = 0;
const spotId = () => `heal-${Date.now().toString(36)}-${(made += 1)}`;

export function HealTool({ engine, id, photo, recipe, onCommit, setPen, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const saved = useMemo(() => (recipe?.heal ?? []).map((spot) => ({ ...spot })), [recipe?.heal]);
  const [spots, setSpots] = useState<HealSpot[]>(saved);
  const [selected, setSelected] = useState<string | null>(saved[saved.length - 1]?.id ?? null);
  const [note, setNote] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const sources = useRef(new Map<string, { list: HealSource[]; at: number }>());
  const moving = useRef<string | null>(null);
  const sample = usePictureSample(photo.edit.afterUrl);
  // While a new exact picture loads its sample is not there yet: sources are measured on this photo's last one, so a
  // spot moved in that moment still gets measured sources (never none, which made Next source skip one).
  const lastSample = useRef<{ id: string; rgba: NonNullable<typeof sample> } | null>(null);
  if (sample) lastSample.current = { id, rgba: sample };
  const measured = sample ?? (lastSample.current?.id === id ? lastSample.current.rgba : null);
  const pixels = photo.edit.pixels;
  const aspect = pixels ? pixels.height / pixels.width : measured ? measured.height / measured.width : 1;
  const nextTip = useTip(T.healNextTip);
  const moveTip = useTip(T.healMoveTip);

  useEffect(() => {
    if (moving.current) return;
    setSpots(saved);
    setSelected((prev) => saved.some((spot) => spot.id === prev) ? prev : saved.at(-1)?.id ?? null);
  }, [saved]);
  useEffect(() => { if (photo.edit.renderState === 'exact') setWaiting(false); }, [photo.edit.renderState, photo.edit.exactSeq]);

  const measure = (x: number, y: number, r: number): HealSource[] => {
    if (!measured) return [];
    try { return findHealSources(measured.data, measured.width, measured.height, 4, x, y, r, 6); } catch { return []; }
  };
  const save = (next: HealSpot[]) => {
    moving.current = null;
    setSpots(next);
    if (!ready) return;
    engine.setHeal(id, next);
    setWaiting(true);
    onCommit();
  };
  const place = (x: number, y: number) => {
    if (!ready) return;
    if (spots.length >= MAX_HEAL_SPOTS) { setNote(T.healFull); return; }
    setNote(null);
    const found = measure(x, y, DEFAULT_HEAL_RADIUS);
    const spot = newHealSpot(spotId(), x, y, found);
    sources.current.set(spot.id, { list: found, at: 0 });
    setSelected(spot.id);
    save([...spots, spot]);
  };
  const tapOnPhoto = (x: number, y: number) => {
    // Pick the nearest existing repair without applying it twice. Use the same long-edge
    // radius as the renderer, with a small screen-space tolerance for tiny dust spots.
    const screenWidth = contentScreenWidth();
    const tolerance = screenWidth > 0 ? 8 / screenWidth : 0;
    let nearest: HealSpot | null = null;
    let distance = Infinity;
    for (const spot of spots) {
      if (spot.hidden) continue;
      const at = Math.hypot(x - spot.x, (y - spot.y) * aspect);
      if (at <= Math.max(tolerance, spot.r * Math.max(1, aspect)) && at <= distance) {
        nearest = spot;
        distance = at;
      }
    }
    if (nearest) { setSelected(nearest.id); setNote(null); } else place(x, y);
  };
  const placeRef = useRef(tapOnPhoto);
  placeRef.current = tapOnPhoto;

  // While the tool is open, a click (mouse) or a pen tap on the photo places a spot. A finger keeps moving the photo.
  useEffect(() => {
    let start: { fx: number; fy: number } | null = null;
    setPen({
      brush: () => ({ size: 24, flow: 1 }),
      mousePaints: true,
      onStrokeStart: (point) => { start = { fx: point.fx, fy: point.fy }; },
      onStrokeEnd: (point) => {
        const at = start;
        start = null;
        if (at && point && at.fx >= 0 && at.fx <= 1 && at.fy >= 0 && at.fy <= 1) placeRef.current(at.fx, at.fy);
      },
    });
    return () => setPen(null);
  }, [id, setPen]);

  const replace = (next: HealSpot, list = spots) => list.map((spot) => (spot.id === next.id ? next : spot));
  /** A spot moved to a new place copies from the best source measured there (the old ones were for the old place). */
  const relocated = (spot: HealSpot): HealSpot => {
    const found = measure(spot.x, spot.y, spot.r);
    sources.current.set(spot.id, { list: found, at: 0 });
    return found.length ? withSource(spot, found, 0) : spot;
  };
  const current = spots.find((spot) => spot.id === selected) ?? null;
  const sourceOf = (spot: HealSpot) => sources.current.get(spot.id);

  const nextSource = (spot: HealSpot) => {
    let known = sourceOf(spot);
    if (!known || !known.list.length) {
      const list = measure(spot.x, spot.y, spot.r);
      known = { list, at: list.findIndex((s) => Math.abs(s.sx - spot.sx) < 1e-4 && Math.abs(s.sy - spot.sy) < 1e-4) };
    }
    if (!known.list.length) { setNote(T.healSourceGuess); return; }
    const at = (known.at + 1) % known.list.length;
    sources.current.set(spot.id, { list: known.list, at });
    save(replace(withSource(spot, known.list, at)));
  };
  const remove = (spot: HealSpot) => {
    const index = spots.findIndex((s) => s.id === spot.id);
    const next = spots.filter((s) => s.id !== spot.id);
    sources.current.delete(spot.id);
    setSelected(next[Math.max(0, index - 1)]?.id ?? null);
    save(next);
  };
  const onSpotKeys = (spot: HealSpot) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = nudgeHealSpot(spots.find((s) => s.id === spot.id) ?? spot, event.key, event.shiftKey);
    if (!next) {
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); remove(spot); }
      return;
    }
    event.preventDefault();
    event.stopPropagation(); // the arrows move the spot, never the photo
    moving.current = spot.id;
    setSelected(spot.id);
    setSpots((list) => replace(next, list));
  };
  const onSpotKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.key.startsWith('Arrow') || !moving.current) return;
    event.stopPropagation();
    const moved = spots.find((spot) => spot.id === moving.current);
    save(moved ? replace(relocated(moved)) : spots);
  };

  const sourceWords = (spot: HealSpot) => {
    const known = sourceOf(spot);
    if (known && known.list.length) return say('healSource', { n: known.at + 1, total: known.list.length });
    if (known) return T.healSourceGuess;
    return null;
  };

  const guideWidth = 1000, guideHeight = guideWidth * aspect;
  const guideRadius = (spot: HealSpot) => spot.r * Math.max(guideWidth, guideHeight);

  return (
    <ToolFrame title={T.toolHeal} tip={T.toolHealTip} onBack={onBack} testId="v3-tool-heal">
      {spots.length > 0 && (
        <CanvasLayer testId="v3-heal-guides">
          <svg className="v3-heal-guides" viewBox={`0 0 ${guideWidth} ${guideHeight}`} aria-hidden="true">
            {current && !current.hidden && (
              <>
                <line className="v3-heal-guide is-source" x1={current.x * guideWidth} y1={current.y * guideHeight}
                  x2={current.sx * guideWidth} y2={current.sy * guideHeight} />
                <circle className="v3-heal-guide is-source" cx={current.sx * guideWidth} cy={current.sy * guideHeight}
                  r={guideRadius(current)} data-testid="v3-heal-source-guide" />
              </>
            )}
            {spots.filter((spot) => !spot.hidden).map((spot) => (
              <circle key={spot.id} className={spot.id === current?.id ? 'v3-heal-guide is-current' : 'v3-heal-guide'}
                cx={spot.x * guideWidth} cy={spot.y * guideHeight} r={guideRadius(spot)}
                data-current={spot.id === current?.id ? 'yes' : 'no'} data-testid="v3-heal-spot-guide" />
            ))}
          </svg>
        </CanvasLayer>
      )}
      <p className="v3-muted v3-tool-hint">{T.healHint}</p>
      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" disabled={!ready} onClick={() => place(0.5, 0.5)} data-testid="v3-heal-add">{T.healAdd}</button>
      </div>
      <h4 className="v3-tool-sub">{T.healSpots}</h4>
      {spots.length === 0 ? <p className="v3-muted" data-testid="v3-heal-none">{T.healNone}</p> : (
        <ol className="v3-heal-list" aria-label={T.healSpots}>
          {spots.map((spot, index) => {
            const words = sourceWords(spot);
            return (
              <li key={spot.id} className={spot.id === selected ? 'v3-heal-item is-selected' : 'v3-heal-item'} data-testid="v3-heal-spot">
                <button type="button" className="v3-heal-name" aria-pressed={spot.id === selected} onClick={() => setSelected(spot.id)}
                  onKeyDown={onSpotKeys(spot)} onKeyUp={onSpotKeyUp} {...moveTip.props}>
                  <b>{say('healSpot', { n: index + 1 })}</b>
                  <span className="v3-muted">{say('healSpotWhere', { x: pct1(spot.x), y: pct1(spot.y) })}</span>
                  {words && <span className="v3-muted">{words}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
      {moveTip.node}{nextTip.node}
      {current && (
        <div role="group" aria-label={say('healSpot', { n: spots.indexOf(current) + 1 })}>
          <div className="v3-tool-row">
            <button type="button" className="v3-button v3-small" disabled={!ready} onClick={() => nextSource(current)} data-testid="v3-heal-next" {...nextTip.props}>{T.healNext}</button>
            <button type="button" className="v3-button v3-small" disabled={!ready} onClick={() => remove(current)} data-testid="v3-heal-remove">{T.healRemove}</button>
          </div>
          <div className="v3-tool-fields">
            <NumberField label={T.healAcross} value={pct1(current.x)} min={0} max={100} step={0.5} testId="v3-heal-x"
              onCommit={(value) => save(replace(relocated(moveHealSpot(current, value / 100, current.y))))} />
            <NumberField label={T.healDown} value={pct1(current.y)} min={0} max={100} step={0.5} testId="v3-heal-y"
              onCommit={(value) => save(replace(relocated(moveHealSpot(current, current.x, value / 100))))} />
            <NumberField label={T.healSize} value={pct1(current.r)} min={pct1(MIN_HEAL_RADIUS)} max={pct1(MAX_HEAL_RADIUS)} step={0.1} testId="v3-heal-size"
              onCommit={(value) => save(replace(relocated(sizedHealSpot(current, value / 100))))} />
          </div>
        </div>
      )}
      {note && <p className="v3-tool-note" role="status">{note}</p>}
      {waiting && <p className="v3-tool-note" role="status" data-testid="v3-heal-soon">{T.healSoon}</p>}
      <p className="v3-muted v3-tool-hint">{T.healHonest}</p>
    </ToolFrame>
  );
}
