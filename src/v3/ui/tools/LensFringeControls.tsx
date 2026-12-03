import { hasFringeEdit } from '../../../core/fringe';
import type { EditTabSlotProps } from '../editTabSlots';
import { namedStep } from '../historyStore';
import { T, say, signedValue, percent } from '../text';
import { DraftSlider } from './toolKit';

// These names already describe the same corrections in every supported editor language.
const controls = {
  purple: ['fringePurple', 'fringePurpleHelp'],
  green: ['fringeGreen', 'fringeGreenHelp'],
  red: ['fringeRed', 'fringeRedHelp'],
  blue: ['fringeBlue', 'fringeBlueHelp'],
} as const;
const zeroCa = { red: 0, blue: 0 };
const zeroFringe = { purple: 0, green: 0 };

export function LensFringeControls({ engine, id, recipe, onCommit }: EditTabSlotProps) {
  if (!recipe) return null;
  const lateral = recipe.lateralCa ?? zeroCa;
  const fringe = recipe.defringe ?? zeroFringe;
  return (
    <details data-testid="v3-lens-fringe">
      <summary className="v3-button" style={{ display: 'list-item' }}>
        {T.fringeHeading}{hasFringeEdit(recipe) && <span className="v3-tab-changed"> {T.tabChanged}</span>}
      </summary>
      <p className="v3-muted v3-tool-hint">{T.fringeHelp}</p>
      <p className="v3-muted v3-tool-hint">{T.fxOnRelease}</p>
      {(['purple', 'green', 'red', 'blue'] as const).map((field) => {
        const isLateral = field === 'red' || field === 'blue';
        const [labelKey, tipKey] = controls[field];
        const label = T[labelKey];
        const format = isLateral ? signedValue : percent;
        const value = isLateral ? lateral[field] : fringe[field];
        return (
          <DraftSlider key={field} label={label}
            tip={T[tipKey]}
            min={isLateral ? -100 : 0} max={100} step={1} value={Math.round(value * 100)} format={format}
            testId={`v3-lens-fringe-${field}`}
            // This exact pixel stage is not in the fast slider preview. Run it once on release.
            onDraft={() => {}}
            onCommit={(next) => {
              const patch = field === 'red' || field === 'blue'
                ? { lateralCa: { ...lateral, [field]: next / 100 } }
                : { defringe: { ...fringe, [field]: next / 100 } };
              namedStep(engine, id, say('histSlider', { name: label, value: format(next) }), () => engine.updateRecipe(id, patch));
              onCommit();
            }} />
        );
      })}
    </details>
  );
}
