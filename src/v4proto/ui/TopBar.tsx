/** The top bar, the same on every screen: name, the four steps, Colour vision and Focus. */
import type { VisionMode } from '../../core/colourVision';

export type Screen = 'add' | 'choose' | 'edit' | 'export';

const STEPS: readonly { screen: Screen; label: string }[] = [
  { screen: 'add', label: 'Add' },
  { screen: 'choose', label: 'Choose' },
  { screen: 'edit', label: 'Edit' },
  { screen: 'export', label: 'Export' },
];

export function TopBar({ screen, canChoose, canEdit, onScreen, vision, onVision, focus, onFocus }: {
  screen: Screen;
  canChoose: boolean;
  canEdit: boolean;
  onScreen: (screen: Screen) => void;
  vision: VisionMode;
  onVision: (mode: VisionMode) => void;
  focus: boolean;
  onFocus: (on: boolean) => void;
}) {
  const enabled = (step: Screen) => step === 'add' || (step === 'choose' ? canChoose : canEdit);
  return (
    <header className="v3-top v4-top">
      <h1 className="v3-brand" data-testid="v4-heading">InFlight</h1>
      <nav aria-label="Steps" className="v3-steps">
        <ol>
          {STEPS.map((step, index) => (
            <li key={step.screen}>
              <button type="button" className="v3-step" aria-current={screen === step.screen ? 'step' : undefined}
                disabled={!enabled(step.screen)} onClick={() => onScreen(step.screen)}>
                <span className="v3-step-number" aria-hidden="true">{index + 1}</span>
                <span>{step.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="v4-top-tools">
        <label className="v4-inline">
          <span>Colour vision</span>
          <select value={vision} onChange={(event) => onVision(event.currentTarget.value as VisionMode)} data-testid="v4-vision">
            <option value="off">Off</option>
            <option value="red-green">Red-green</option>
            <option value="blue-yellow">Blue-yellow</option>
          </select>
        </label>
        <button type="button" className="v3-button v3-quiet" aria-pressed={focus} onClick={() => onFocus(!focus)}>
          {focus ? 'Focus: on' : 'Focus: off'}
        </button>
      </div>
    </header>
  );
}
