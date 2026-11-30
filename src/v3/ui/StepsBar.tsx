/**
 * The top bar: the InFlight logo, the four steps, and Start again (asks first; originals are never touched).
 * On a phone the steps become a bottom tab bar in thumb reach (CSS only, same buttons), each with an icon and a word.
 * A step already passed shows a tick and says "done" to a screen reader; the current step is outlined and bold, never
 * shown by colour alone.
 */
import { useState } from 'react';
import logoDark from '../../assets/brand/logo/inflight-logo-horizontal-dark.svg';
import logoLight from '../../assets/brand/logo/inflight-logo-horizontal-light.svg';
import { Icon, type IconName } from './Icons';
import { T } from './text';

export type Screen = 'add' | 'choose' | 'edit' | 'export';

const STEPS: readonly { screen: Screen; label: 'stepAdd' | 'stepChoose' | 'stepEdit' | 'stepExport'; icon: IconName }[] = [
  { screen: 'add', label: 'stepAdd', icon: 'add' },
  { screen: 'choose', label: 'stepChoose', icon: 'choose' },
  { screen: 'edit', label: 'stepEdit', icon: 'edit' },
  { screen: 'export', label: 'stepExport', icon: 'export' },
];

export function StepsBar({ screen, canChoose, canEdit, onScreen, onStartAgain, theme = 'dark' }: {
  screen: Screen;
  canChoose: boolean;
  canEdit: boolean;
  onScreen: (screen: Screen) => void;
  onStartAgain?: () => void;
  theme?: 'dark' | 'light';
}) {
  const [confirming, setConfirming] = useState(false);
  const enabled = (step: Screen) => step === 'add' || (step === 'choose' ? canChoose : canEdit);
  const currentIndex = STEPS.findIndex((step) => step.screen === screen);
  return (
    <header className="v3-top">
      <h1 className="v3-brand" data-testid="v3-heading">
        <img src={theme === 'light' ? logoLight : logoDark} alt={T.appName} className="v3-logo" draggable={false} />
      </h1>
      <nav aria-label={T.stepsLabel} className="v3-steps">
        <ol>
          {STEPS.map((step, index) => {
            const done = index < currentIndex && enabled(step.screen);
            return (
              <li key={step.screen}>
                <button
                  type="button"
                  className={`v3-step${done ? ' is-done' : ''}`}
                  aria-current={screen === step.screen ? 'step' : undefined}
                  disabled={!enabled(step.screen)}
                  onClick={() => onScreen(step.screen)}
                >
                  <span className="v3-step-number" aria-hidden="true">{done ? <Icon name="tick" size={14} /> : index + 1}</span>
                  <span className="v3-step-icon" aria-hidden="true"><Icon name={done ? 'tick' : step.icon} size={22} /></span>
                  <span className="v3-step-label">{T[step.label]}</span>
                  {done && <span className="v3-sr-only">, {T.stepDone}</span>}
                </button>
              </li>
            );
          })}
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
            <button type="button" className="v3-button v3-quiet" onClick={() => setConfirming(true)}>
              <Icon name="restart" /><span>{T.startAgain}</span>
            </button>
          )}
        </div>
      )}
    </header>
  );
}
