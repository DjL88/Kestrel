/**
 * Edit's Adjust tab (spec section 4): 14 sliders in three groups, Light | Colour | Detail, one open at a time. Each
 * group says "Changed" in words and has its own Back to Auto. A slider drafts on the GPU while it moves (no history)
 * and makes one `updateRecipe` call on release: one named Undo step.
 *
 * On a phone: the group pills, a sideways row of value chips, then one wide slider labelled at each end in words
 * ("Darker … Brighter"); "All sliders" shows the whole group.
 */
import { useState } from 'react';
import { autoBase, backToAutoPatch, groupChanged, sliderAt, whiteBalanceChanged } from './adjustLogic';
import type { EditTabSlotProps } from './editTabSlots';
import { namedStep } from './historyStore';
import { useV3Settings } from './settings';
import { useShellLayout } from './shellContext';
import { AdjustSlider, calmWords, SliderGroup, type SliderActions } from './SliderGroup';
import { ADJUST_GROUPS, sliderPatch, type AdjustGroupId, type SliderSpec } from './sliders';
import { T, say, signedValue, type TextKey } from './text';
import { WhiteBalanceSection } from './WhiteBalanceSection';
import './studio.css';

const GROUP_WORDS: Record<AdjustGroupId, TextKey> = { light: 'adjGroupLight', colour: 'adjGroupColour', detail: 'adjGroupDetail' };

/** The open group, kept while moving between photos and tabs in this window. */
let openGroup: AdjustGroupId = 'light';
let phoneField: SliderSpec['field'] | null = null;

export function AdjustTab({ engine, id, photo, recipe, onDraft, onCommit, setPen }: EditTabSlotProps) {
  const phone = useShellLayout() === 'phone';
  const { calmReadouts } = useV3Settings();
  const [group, setGroupState] = useState<AdjustGroupId>(openGroup);
  const [all, setAll] = useState(false);
  const [field, setFieldState] = useState<SliderSpec['field'] | null>(phoneField);
  const setGroup = (next: AdjustGroupId) => { openGroup = next; setGroupState(next); };
  const setField = (next: SliderSpec['field']) => { phoneField = next; setFieldState(next); };

  const ready = (photo.edit.status === 'ready' || photo.edit.status === 'left-as-shot') && Boolean(recipe);
  const base = autoBase(photo.edit);
  const current = ADJUST_GROUPS.find((g) => g.id === group) ?? ADJUST_GROUPS[0];
  const colourSliders = ADJUST_GROUPS.find((g) => g.id === 'colour')?.sliders;
  /** A group differs from Auto; Colour also when the temperature in kelvin does. */
  const changedOf = (sliders: readonly SliderSpec[]) => groupChanged(recipe, base, sliders)
    || (sliders === colourSliders && whiteBalanceChanged(recipe, base));

  const actions: SliderActions = {
    onStart: () => engine.setInteracting(true),
    onDraft: (spec, value) => { if (recipe) onDraft({ ...recipe, ...sliderPatch(spec, value) }); },
    onCommit: (spec, value) => {
      engine.setInteracting(false);
      const v = sliderAt(spec, value);
      namedStep(engine, id, say('histSlider', { name: T[spec.label], value: signedValue(v) }), () => engine.updateRecipe(id, sliderPatch(spec, v)));
      onCommit();
    },
    onEnd: () => { engine.setInteracting(false); onDraft(null); },
  };
  const backToAuto = (sliders: readonly SliderSpec[], title: string) => {
    const patch = backToAutoPatch(base, sliders);
    // Colour's Back to Auto also takes the temperature in kelvin back (Auto never sets one, so as shot).
    if (sliders === colourSliders) (patch as Record<string, unknown>).whiteBalance = base?.whiteBalance;
    if (recipe) {
      const draft = { ...recipe } as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(patch)) { if (value === undefined) delete draft[key]; else draft[key] = value; }
      onDraft(draft as unknown as typeof recipe);
    }
    namedStep(engine, id, say('histGroupAuto', { group: title }), () => engine.updateRecipe(id, patch));
    onCommit();
  };

  if (!ready) return <p className="v3-muted v3-studio-note" data-testid="v3-adjust-waiting">{T.studioNotReady}</p>;

  const pills = (
    <div className="v3-studio-pills" role="group" aria-label={T.adjGroups}>
      {ADJUST_GROUPS.map((g) => {
        const changed = changedOf(g.sliders);
        return (
          <button key={g.id} type="button" className="v3-chip" aria-pressed={group === g.id} onClick={() => setGroup(g.id)} data-testid={`v3-adj-group-${g.id}`}>
            <span>{T[GROUP_WORDS[g.id]]}</span>
            {changed && <span className="v3-tab-changed"><span aria-hidden="true" className="v3-dot" />{T.tabChanged}</span>}
          </button>
        );
      })}
    </div>
  );
  const title = T[GROUP_WORDS[current.id]];
  const whiteBalance = current.id === 'colour' && (
    <WhiteBalanceSection engine={engine} id={id} photo={photo} recipe={recipe} onDraft={onDraft} onCommit={onCommit} setPen={setPen} />
  );

  if (phone && !all) {
    const spec = current.sliders.find((s) => s.field === field) ?? current.sliders[0];
    return (
      <div className="v3-adjust is-phone" data-testid="v3-adjust">
        {/* One sideways row (groups, then the group's values) so the wide slider stays in view at half height. */}
        <div className="v3-studio-scroll">
        {pills}
        <span className="v3-studio-divider" aria-hidden="true" />
        <div className="v3-studio-chips" role="group" aria-label={title} data-testid="v3-adj-chips">
          {current.sliders.map((s) => {
            const value = Number((recipe as unknown as Record<string, unknown>)[s.field] ?? 0) || 0;
            return (
              <button key={s.field} type="button" className="v3-chip" aria-pressed={s.field === spec.field} onClick={() => setField(s.field)}>
                <span>{T[s.label]}</span> <span className="v3-chip-value">{calmReadouts ? calmWords(s, value) : signedValue(value)}</span>
              </button>
            );
          })}
        </div>
        </div>
        <AdjustSlider spec={spec} recipe={recipe} base={base} disabled={!ready} calm={calmReadouts} actions={actions} wide />
        <div className="v3-row v3-studio-row">
          <button type="button" className="v3-button v3-quiet" onClick={() => setAll(true)} data-testid="v3-adj-all">{T.adjAllSliders}</button>
          <button type="button" className="v3-button v3-quiet" disabled={!changedOf(current.sliders)}
            onClick={() => backToAuto(current.sliders, title)} aria-label={say('adjBackToAutoOf', { group: title })}>{T.adjBackToAuto}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="v3-adjust" data-testid="v3-adjust">
      {pills}
      {whiteBalance}
      <SliderGroup title={title} sliders={current.sliders} recipe={recipe} base={base} disabled={!ready} calm={calmReadouts}
        actions={actions} onBackToAuto={() => backToAuto(current.sliders, title)} testId={`v3-adj-body-${current.id}`}
        changed={changedOf(current.sliders)} />
      {phone && <button type="button" className="v3-button v3-quiet" onClick={() => setAll(false)}>{T.adjOneSlider}</button>}
    </div>
  );
}
