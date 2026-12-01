/**
 * Colour grading (owner, 1 Dec 2026: V2's control back, simpler). Choose Shadows, Midtones or Highlights by name, then
 * its hue (always said in words, "about orange", never by the colour alone) and strength; one balance for all three.
 * The recipe's `grade` is drawn by every renderer already; the values use V2's scale and V2's mapping (effectsLogic.ts).
 * Sliders draft to the GPU preview while they move and make one named Undo step on release.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { GradeHueFamily } from '../../../core/colourGrade';
import type { ColourGradeRecipe } from '../../../v2/ui/contract';
import {
  GRADE_RANGES, gradeOf, gradePatch, hueFamily, rangeChanged, withGradeValue, withPatch, type GradeKey, type GradeRange,
} from '../effectsLogic';
import type { EditTabSlotProps } from '../editTabSlots';
import { namedStep } from '../historyStore';
import { T, say, type TextKey } from '../text';
import { DraftSlider, ToolFrame } from './toolKit';

const RANGE_WORDS: Record<GradeRange, TextKey> = { shadows: 'gradeShadows', midtones: 'gradeMidtones', highlights: 'gradeHighlights' };
const HUE_WORDS: Record<GradeHueFamily, TextKey> = {
  red: 'hueRed', orange: 'hueOrange', yellow: 'hueYellow', green: 'hueGreen', aqua: 'hueAqua', blue: 'hueBlue', purple: 'huePurple', magenta: 'hueMagenta',
};
/** The hue track under the slider: a secondary cue, the readout always names the colour. */
const HUE_TRACK = 'linear-gradient(to right, hsl(0 70% 55%), hsl(60 70% 55%), hsl(120 70% 55%), hsl(180 70% 55%), hsl(240 70% 55%), hsl(300 70% 55%), hsl(360 70% 55%))';
const signed = (value: number) => (value > 0 ? `+${Math.round(value)}` : value < 0 ? `−${Math.abs(Math.round(value))}` : '0');

/** "24° · about orange". */
export const hueWords = (hue: number): string => `${Math.round(hue)}° · ${say('gradeHueName', { name: T[HUE_WORDS[hueFamily(hue)]] })}`;

let openRange: GradeRange = 'shadows';

export function GradeTool({ engine, id, photo, recipe, onDraft, onCommit, onBack }: EditTabSlotProps & { onBack: () => void }) {
  const ready = Boolean(recipe) && (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot');
  const grade = gradeOf(recipe);
  const [range, setRangeState] = useState<GradeRange>(openRange);
  const setRange = (next: GradeRange) => { openRange = next; setRangeState(next); };
  const rangesRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => onDraft(null), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = (next: ColourGradeRecipe) => { if (recipe) onDraft(withPatch(recipe, gradePatch(recipe, next))); };
  const save = (next: ColourGradeRecipe | undefined, label: string) => {
    if (!ready || !recipe) return;
    namedStep(engine, id, label, () => engine.updateRecipe(id, gradePatch(recipe, next)));
    onCommit();
  };
  const name = T[RANGE_WORDS[range]];
  const current = grade[range];
  const set = (key: GradeKey, value: number) => withGradeValue(grade, range, key, value);

  const onRangeKeys = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = GRADE_RANGES.indexOf(range);
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? GRADE_RANGES.length - 1 : step ? (index + step + GRADE_RANGES.length) % GRADE_RANGES.length : null;
    if (to === null) return;
    event.preventDefault();
    event.stopPropagation(); // the arrows choose a range, never the photo
    setRange(GRADE_RANGES[to]);
    rangesRef.current?.querySelector<HTMLButtonElement>(`[data-range="${GRADE_RANGES[to]}"]`)?.focus();
  };

  return (
    <ToolFrame title={T.toolGrade} tip={T.toolGradeTip} onBack={onBack} testId="v3-tool-grade">
      <div className="v3-grade-ranges" role="radiogroup" aria-label={T.gradeRanges} ref={rangesRef} onKeyDown={onRangeKeys}>
        {GRADE_RANGES.map((key) => {
          const word = T[RANGE_WORDS[key]];
          const changed = rangeChanged(grade, key);
          const { hue, amount } = grade[key];
          return (
            <button key={key} type="button" role="radio" aria-checked={range === key} tabIndex={range === key ? 0 : -1} data-range={key}
              className="v3-mixer-band" onClick={() => setRange(key)} data-testid="v3-grade-range"
              aria-label={changed ? say('gradeRangeChanged', { range: word }) : word}>
              <span className="v3-mixer-swatch" aria-hidden="true"
                style={{ background: amount > 0 ? `hsl(${hue} ${Math.round(20 + amount * 0.6)}% 55%)` : 'transparent' }} />
              <span className="v3-mixer-name">{word}</span>
              {changed && <span className="v3-mixer-changed" aria-hidden="true">•</span>}
            </button>
          );
        })}
      </div>
      <DraftSlider key={`hue-${range}`} label={`${name} · ${T.gradeHue}`} tip={T.gradeHueTip} min={0} max={359} step={1}
        value={current.hue} format={hueWords} disabled={!ready} testId="v3-grade-hue"
        onDraft={(v) => draft(set('hue', v))} onCommit={(v) => save(set('hue', v), `${name} · ${T.gradeHue} ${hueWords(v)}`)} />
      <div className="v3-grade-hue-track" aria-hidden="true" style={{ background: HUE_TRACK }} />
      <DraftSlider key={`amount-${range}`} label={`${name} · ${T.gradeStrength}`} tip={T.gradeStrengthTip} min={0} max={100} step={1}
        value={current.amount} format={(v) => String(Math.round(v))} disabled={!ready} testId="v3-grade-amount"
        onDraft={(v) => draft(set('amount', v))} onCommit={(v) => save(set('amount', v), `${name} · ${T.gradeStrength} ${Math.round(v)}`)} />
      <DraftSlider label={T.gradeBalance} tip={T.gradeBalanceTip} min={-100} max={100} step={1}
        value={grade.balance} format={signed} disabled={!ready} testId="v3-grade-balance"
        onDraft={(v) => draft({ ...grade, balance: v })} onCommit={(v) => save({ ...grade, balance: v }, `${T.gradeBalance} ${signed(v)}`)} />
      <div className="v3-tool-row">
        <button type="button" className="v3-button v3-small" disabled={!ready || !recipe?.grade} onClick={() => save(undefined, T.gradeReset)} data-testid="v3-grade-reset">
          {T.gradeReset}
        </button>
      </div>
    </ToolFrame>
  );
}
