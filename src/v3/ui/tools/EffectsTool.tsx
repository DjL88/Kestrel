/**
 * Effects (owner, 1 Dec 2026: V2's Dehaze, Vignette and Grain back, simpler). Ten sliders in five short groups (glow and zoom burst added for effects B2/B3), with
 * V2's scale, defaults and mapping (effectsLogic.ts). A vignette's size and feather, and grain's size and roughness, are
 * switched off until there is a vignette or grain to shape. Each release makes one named Undo step.
 *
 * No GPU draft while a slider moves: the GPU pass (src/v3/ui/live/gpuPreview.ts, renderEditOnGpu) draws tone, curve,
 * mixer, grade and detail but not dehaze, vignette or grain, so a draft would show the photo without them (an existing
 * vignette would vanish while you strengthen it). The current exact render stays on screen, a short line says the photo
 * updates on release, and the exact render shows the new value. V2's coloured vignette, edge blur and roundness are left
 * for a later PR.
 */
import { useEffect } from 'react';
import {
  DEFAULT_GLOW_SIZE, DEFAULT_GRAIN_SIZE, DEFAULT_VIGNETTE_FEATHER, DEFAULT_VIGNETTE_SIZE, effectPatch, effectValues, glowOn, grainOn, noVignettePatch, vignetteOn,
  type EffectKey,
} from '../effectsLogic';
import type { EditTabSlotProps } from '../editTabSlots';
import { namedStep } from '../historyStore';
import { T, type TextKey } from '../text';
import { DraftSlider, ToolFrame } from './toolKit';

const signed = (value: number) => (value > 0 ? `+${Math.round(value)}` : value < 0 ? `−${Math.abs(Math.round(value))}` : '0');
const plain = (value: number) => String(Math.round(value));

interface Row { key: EffectKey; label: TextKey; tip: TextKey; min: number; max: number; home: number; format: (v: number) => string }
const GROUPS: readonly { heading: TextKey; rows: readonly Row[] }[] = [
  { heading: 'fxDehaze', rows: [{ key: 'dehaze', label: 'fxDehaze', tip: 'fxDehazeTip', min: -100, max: 100, home: 0, format: signed }] },
  {
    heading: 'fxVignette',
    rows: [
      { key: 'vignette', label: 'fxVignette', tip: 'fxVignetteTip', min: -100, max: 100, home: 0, format: signed },
      { key: 'vignetteSize', label: 'fxSize', tip: 'fxSizeTip', min: 0, max: 100, home: DEFAULT_VIGNETTE_SIZE, format: plain },
      { key: 'vignetteFeather', label: 'fxFeather', tip: 'fxFeatherTip', min: 0, max: 100, home: DEFAULT_VIGNETTE_FEATHER, format: plain },
    ],
  },
  {
    heading: 'fxGrain',
    rows: [
      { key: 'grain', label: 'fxGrain', tip: 'fxGrainTip', min: 0, max: 100, home: 0, format: plain },
      { key: 'grainSize', label: 'fxGrainSize', tip: 'fxGrainSizeTip', min: 0, max: 100, home: DEFAULT_GRAIN_SIZE, format: plain },
      { key: 'grainRoughness', label: 'fxRoughness', tip: 'fxRoughnessTip', min: 0, max: 100, home: 0, format: plain },
    ],
  },
  {
    heading: 'fxGlow',
    rows: [
      { key: 'glow', label: 'fxGlow', tip: 'fxGlowTip', min: 0, max: 100, home: 0, format: plain },
      { key: 'glowSize', label: 'fxGlowSize', tip: 'fxGlowSizeTip', min: 0, max: 100, home: Math.round(DEFAULT_GLOW_SIZE * 100), format: plain },
    ],
  },
  { heading: 'fxZoomBurst', rows: [{ key: 'zoomBurst', label: 'fxZoomBurst', tip: 'fxZoomBurstTip', min: 0, max: 100, home: 0, format: plain }] },
];
/** Shape sliders that need something to shape first. */
const NEEDS: Partial<Record<EffectKey, 'vignette' | 'grain' | 'glow'>> = { vignetteSize: 'vignette', vignetteFeather: 'vignette', grainSize: 'grain', grainRoughness: 'grain', glowSize: 'glow' };

export function EffectsTool({ engine, id, photo, recipe, onDraft, onCommit, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const values = effectValues(recipe);
  useEffect(() => () => onDraft(null), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  // No GPU draft (see the header): the GPU pass cannot draw these, so the exact render stays until release.
  const noDraft = () => onDraft(null);

  const commit = (label: string, patch: () => Parameters<typeof engine.updateRecipe>[1]) => {
    if (!ready || !recipe) return;
    namedStep(engine, id, label, () => engine.updateRecipe(id, patch()));
    onCommit();
  };
  const off = (row: Row) => (NEEDS[row.key] === 'vignette' && !vignetteOn(recipe)) || (NEEDS[row.key] === 'grain' && !grainOn(recipe)) || (NEEDS[row.key] === 'glow' && !glowOn(recipe));

  return (
    <ToolFrame title={T.toolEffects} tip={T.toolEffectsTip} onBack={onBack} testId="v3-tool-effects">
      <p className="v3-muted v3-tool-hint" data-testid="v3-fx-on-release">{T.fxOnRelease}</p>
      {GROUPS.map((group) => (
        <div key={group.heading} className="v3-effects-group" role="group" aria-label={T[group.heading]} data-testid={`v3-effects-${group.rows[0].key}`}>
          {group.rows.length > 1 && <h4 className="v3-small-heading">{T[group.heading]}</h4>}
          {group.rows.map((row) => (
            <DraftSlider key={row.key} label={T[row.label]} tip={T[row.tip]} min={row.min} max={row.max} step={1} home={row.home}
              value={values[row.key]} format={row.format} disabled={!ready || off(row)} testId={`v3-fx-${row.key}`}
              onDraft={noDraft}
              onCommit={(v) => commit(`${T[row.label]} ${row.format(v)}`, () => effectPatch(recipe!, row.key, v))} />
          ))}
          {group.heading === 'fxVignette' && (
            <div className="v3-tool-row">
              <button type="button" className="v3-button v3-small" disabled={!ready || !vignetteOn(recipe)} data-testid="v3-fx-vignette-reset"
                onClick={() => commit(T.fxResetVignette, noVignettePatch)}>
                {T.fxResetVignette}
              </button>
            </div>
          )}
        </div>
      ))}
    </ToolFrame>
  );
}
