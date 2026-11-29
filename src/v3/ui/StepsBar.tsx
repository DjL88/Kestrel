/** The top bar: the app's name and the four steps, plus Start again (asks first; originals are never touched). */
import { useState } from 'react';
import { T } from './text';

export type Screen = 'add' | 'choose' | 'edit' | 'export';

const STEPS: readonly { screen: Screen; label: 'stepAdd' | 'stepChoose' | 'stepEdit' | 'stepExport' }[] = [
  { screen: 'add', label: 'stepAdd' },
  { screen: 'choose', label: 'stepChoose' },
  { screen: 'edit', label: 'stepEdit' },
  { screen: 'export', label: 'stepExport' },
];

export function StepsBar({ screen, canChoose, canEdit, onScreen, onStartAgain }: {
  screen: Screen;
  canChoose: boolean;
  canEdit: boolean;
  onScreen: (screen: Screen) => void;
  onStartAgain?: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const enabled = (step: Screen) => step === 'add' || (step === 'choose' ? canChoose : canEdit);
  return (
    <header className="v3-top">
      <h1 className="v3-brand" data-testid="v3-heading">{T.appName}</h1>
      <nav aria-label={T.stepsLabel} className="v3-steps">
        <ol>
          {STEPS.map((step, index) => (
            <li key={step.screen}>
              <button
                type="button"
                className="v3-step"
                aria-current={screen === step.screen ? 'step' : undefined}
                disabled={!enabled(step.screen)}
                onClick={() => onScreen(step.screen)}
              >
                <span className="v3-step-number" aria-hidden="true">{index + 1}</span>
                <span>{T[step.label]}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {onStartAgain && (
        <div className="v3-start-again">
          {confirming ? (
            <div role="group" aria-label={T.startAgain} className="v3-confirm">
              <p>{T.startAgainConfirm}</p>
              <button type="button" className="v3-button" onClick={() => { setConfirming(false); onStartAgain(); }}>{T.startAgainYes}</button>
              <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(false)} autoFocus>{T.cancel}</button>
            </div>
          ) : (
            <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(true)}>{T.startAgain}</button>
          )}
        </div>
      )}
    </header>
  );
}
