/**
 * One group of Adjust sliders (Light, Colour or Detail): a heading that says "Changed" in words when any slider differs
 * from Auto, a "Back to Auto" button for the group (one Undo step), then the sliders. Each slider drafts on the GPU while
 * it moves and commits one Undo step on release.
 */
import type { PhotoEdit } from '../../core/photoEdits';
import { autoValueOf, calmAmount, END_WORDS, fieldValue, groupChanged, sideWord } from './adjustLogic';
import { CommitSlider } from './CommitSlider';
import type { SliderSpec } from './sliders';
import { T, known, say, signedValue, type TextKey } from './text';

export const TIP_KEYS: Readonly<Record<SliderSpec['field'], TextKey>> = {
  exposure: 'tipExposure', contrast: 'tipContrast', highlights: 'tipHighlights', shadows: 'tipShadows', whites: 'tipWhites',
  blacks: 'tipBlacks', warmth: 'tipWarmth', tint: 'tipTint', vibrance: 'tipVibrance', colour: 'tipSaturation',
  denoiseOwn: 'tipNoise', texture: 'tipTexture', clarity: 'tipClarity', sharpen: 'tipSharpen',
};

/** The value in words (calm readouts): "Brighter, a little". */
export function calmWords(spec: SliderSpec, value: number): string {
  const amount = calmAmount(value, spec);
  if (amount === 'none') return T.adjEndNone;
  const word = known(sideWord(spec.field, value)) ?? '';
  return say(amount === 'little' ? 'adjCalmLittle' : amount === 'more' ? 'adjCalmMore' : 'adjCalmLot', { word });
}

export const endWords = (spec: SliderSpec): readonly [string, string] =>
  [known(END_WORDS[spec.field][0]) ?? '', known(END_WORDS[spec.field][1]) ?? ''];

export interface SliderActions {
  onStart: () => void;
  onDraft: (spec: SliderSpec, value: number) => void;
  onCommit: (spec: SliderSpec, value: number) => void;
  onEnd: () => void;
}

export function SliderGroup({ title, sliders, recipe, base, disabled, calm, actions, onBackToAuto, testId, changed: changedAlso }: {
  title: string;
  sliders: readonly SliderSpec[];
  recipe: PhotoEdit | null;
  base: PhotoEdit | null;
  disabled: boolean;
  calm: boolean;
  actions: SliderActions;
  onBackToAuto: () => void;
  testId?: string;
  /** The group's own "Changed" when it holds more than these sliders (Colour's temperature in kelvin). */
  changed?: boolean;
}) {
  const changed = changedAlso ?? groupChanged(recipe, base, sliders);
  return (
    <section className="v3-slider-group" aria-label={title} data-testid={testId} data-changed={changed ? 'yes' : 'no'}>
      <div className="v3-slider-group-head">
        <h3 className="v3-small-heading">{title}</h3>
        {changed && <span className="v3-tab-changed" data-testid="v3-group-changed"><span aria-hidden="true" className="v3-dot" />{T.tabChanged}</span>}
        <button type="button" className="v3-button v3-small v3-quiet" disabled={!changed || disabled} onClick={onBackToAuto}
          aria-label={say('adjBackToAutoOf', { group: title })} data-testid="v3-group-back">
          {T.adjBackToAuto}
        </button>
      </div>
      {sliders.map((spec) => (
        <AdjustSlider key={spec.field} spec={spec} recipe={recipe} base={base} disabled={disabled} calm={calm} actions={actions} />
      ))}
    </section>
  );
}

export function AdjustSlider({ spec, recipe, base, disabled, calm, actions, wide = false }: {
  spec: SliderSpec; recipe: PhotoEdit | null; base: PhotoEdit | null; disabled: boolean; calm: boolean; actions: SliderActions; wide?: boolean;
}) {
  return (
    <CommitSlider label={T[spec.label]} min={spec.min} max={spec.max} step={spec.step} value={fieldValue(recipe, spec.field)}
      format={signedValue} words={calm ? (value) => calmWords(spec, value) : undefined} disabled={disabled}
      autoValue={autoValueOf(base, spec.field)} hint={T[TIP_KEYS[spec.field]]} typeable ends={wide ? endWords(spec) : undefined}
      testId={`v3-adj-${spec.field}`} className={wide ? 'is-wide' : undefined}
      onStart={actions.onStart} onDraft={(value) => actions.onDraft(spec, value)} onCommit={(value) => actions.onCommit(spec, value)}
      onEnd={actions.onEnd} />
  );
}
