/**
 * Edit › Adjust › Colour: white balance (V2's Kelvin and eyedropper, simpler). Rules in src/core/whiteBalanceControl.ts.
 *
 * - A RAW shows Temperature in kelvin against the camera's as-shot white, which the RAW engine reads from the file
 *   (`engine.asShotWhite`), and says it is an estimate from the RAW. A JPEG, HEIC or PNG says it has no recorded light,
 *   so Warmth and Tint below move it from how it was saved. Never a made-up kelvin figure.
 * - As shot puts the camera's own white balance back (no kelvin change, Warmth or Tint): one Undo step.
 * - Pick a neutral spot: the next click or tap on the photo reads the unedited working picture round that spot and sets
 *   the white balance that makes it grey (one Undo step). Nothing is drawn over the photo: the pointer is a small ring
 *   only while it hovers, and picking ends with the click (or Esc, or Stop picking). A finger still moves the photo; a
 *   pen tap or a mouse click picks.
 */
import { useEffect, useRef, useState } from 'react';
import type { PhotoEdit } from '../../core/photoEdits';
import {
  AS_SHOT_PATCH, KELVIN_SLIDER_STEPS, isAsShot, kelvinOf, kelvinPatch, kelvinToPosition, pickNeutral, positionToKelvin,
} from '../../core/whiteBalanceControl';
import type { V3Kind } from '../contract';
import { CommitSlider } from './CommitSlider';
import type { EditTabSlotProps } from './editTabSlots';
import { namedStep } from './historyStore';
import { sampleBitmap } from './live/sample';
import { TINT_LIMITS, WARMTH_LIMITS } from './sliders';
import { T, num, say } from './text';

type AsShot = { kelvin: number; duv: number } | null;
type Note = 'wbPicked' | 'wbPickedLimited' | 'wbPickUnreadable' | 'wbPickWaiting' | null;

/** The recipe with a patch laid on, an undefined field removed (as the engine does), for the GPU draft. */
function drafted(recipe: PhotoEdit, patch: Partial<PhotoEdit>): PhotoEdit {
  const next = { ...recipe } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete next[key]; else next[key] = value; }
  return next as unknown as PhotoEdit;
}

const kelvinWords = (kelvin: number) => say('wbKelvin', { k: num(kelvin) });

/** Why a photo without kelvin has none, in words. */
function relativeWords(kind: V3Kind): string {
  return kind === 'raw' ? T.wbRelativeRaw : kind === 'jpeg' ? T.wbRelativeJpeg : T.wbRelativeOther;
}

export function WhiteBalanceSection({ engine, id, photo, recipe, onDraft, onCommit, setPen, autoKelvin }: Pick<EditTabSlotProps, 'engine' | 'id' | 'photo' | 'recipe' | 'onDraft' | 'onCommit' | 'setPen'> & {
  /** Auto's temperature (as shot: Auto never sets kelvin), where Backspace and a double-click on the slider go. */
  autoKelvin?: number | null;
}) {
  const [asShot, setAsShot] = useState<{ id: string; value: AsShot } | null>(null);
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const known = asShot?.id === id ? asShot.value : undefined;
  const reading = photo.kind === 'raw' && known === undefined;

  useEffect(() => {
    let live = true;
    setNote(null);
    setPicking(false);
    if (photo.kind !== 'raw') { setAsShot({ id, value: null }); return undefined; }
    void engine.asShotWhite(id).then((value) => { if (live) setAsShot({ id, value }); });
    return () => { live = false; };
  }, [engine, id, photo.kind]);

  const commit = (label: string, patch: Partial<PhotoEdit>) => {
    if (!recipe) return;
    onDraft(drafted(recipe, patch));
    namedStep(engine, id, label, () => engine.updateRecipe(id, patch));
    onCommit();
  };

  // The latest of everything a click needs, so the pen set once per pick reads the current recipe and estimate.
  const latest = useRef({ recipe, known, commit });
  latest.current = { recipe, known, commit };

  useEffect(() => {
    if (!picking) return undefined;
    let done = false;
    const stop = () => { done = true; setPicking(false); };
    setPen({
      brush: () => ({ size: 12, flow: 1 }),
      mousePaints: true,
      onStrokeEnd: (point) => {
        if (done || !point) return;
        stop();
        void (async () => {
          const proxy = await engine.proxy(id);
          if (!proxy) { setNote('wbPickWaiting'); return; }
          const rgba = sampleBitmap(proxy.bitmap, proxy.width, proxy.height);
          try { proxy.bitmap.close(); } catch { /* not a real bitmap */ }
          if (!rgba) { setNote('wbPickWaiting'); return; }
          const pixels = new Uint8ClampedArray(rgba.data.buffer, rgba.data.byteOffset, rgba.data.length);
          const found = pickNeutral(pixels, rgba.width, rgba.height, point.fx, point.fy, latest.current.known ?? null,
            { warmth: WARMTH_LIMITS, tint: TINT_LIMITS });
          if (!found.patch) { setNote('wbPickUnreadable'); return; }
          latest.current.commit(T.histWbPicked, found.patch);
          setNote(found.limited ? 'wbPickedLimited' : 'wbPicked');
        })();
      },
    });
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); setPen(null); };
  }, [picking, engine, id, setPen]);

  const kelvin = kelvinOf(recipe, known ?? null);
  const atShot = isAsShot(recipe);

  return (
    <section className="v3-slider-group v3-wb" aria-label={T.wbHeading} data-testid="v3-wb">
      <div className="v3-slider-group-head">
        <h3 className="v3-small-heading">{T.wbHeading}</h3>
        <button type="button" className="v3-button v3-small v3-quiet" disabled={!ready || atShot} title={T.wbAsShotTip}
          onClick={() => commit(T.histWbAsShot, { ...AS_SHOT_PATCH })} data-testid="v3-wb-as-shot">{T.wbAsShot}</button>
      </div>
      <p className="v3-muted v3-wb-source" data-testid="v3-wb-source" data-source={known ? 'raw-estimate' : reading ? 'reading' : 'relative'}>
        {reading ? T.wbReading : known ? say('wbAsShotRaw', { k: num(known.kelvin) }) : relativeWords(photo.kind)}
      </p>
      {known && kelvin !== null && (
        <CommitSlider label={T.wbTemperature} min={0} max={KELVIN_SLIDER_STEPS} step={1} value={kelvinToPosition(kelvin)}
          format={(position) => kelvinWords(positionToKelvin(position))} disabled={!ready} hint={T.tipKelvin}
          autoValue={kelvinToPosition(autoKelvin ?? known.kelvin)} testId="v3-wb-kelvin" className="v3-wb-kelvin"
          onStart={() => engine.setInteracting(true)}
          onDraft={(position) => { if (recipe) onDraft(drafted(recipe, kelvinPatch(known.kelvin, positionToKelvin(position)))); }}
          onCommit={(position) => {
            engine.setInteracting(false);
            const k = positionToKelvin(position);
            commit(say('histSlider', { name: T.wbTemperature, value: kelvinWords(k) }), kelvinPatch(known.kelvin, k));
          }}
          onEnd={() => { engine.setInteracting(false); onDraft(null); }} />
      )}
      <div className="v3-row v3-studio-row">
        <button type="button" className="v3-button v3-small" aria-pressed={picking} disabled={!ready}
          onClick={() => { setNote(null); setPicking((on) => !on); }} data-testid="v3-wb-pick">
          {picking ? T.wbPickStop : T.wbPick}
        </button>
      </div>
      {picking && <p className="v3-tool-note" role="status" data-testid="v3-wb-picking">{T.wbPickHow}</p>}
      {!picking && note && <p className="v3-tool-note" role="status" data-testid="v3-wb-note">{T[note]}</p>}
    </section>
  );
}
