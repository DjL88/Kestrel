/**
 * Settings › Learning from your edits: what is kept on this device, the "Learn from my edits" switch (on this device),
 * saving the history as JSON, deleting it, and the separate, opt-in "Help improve automatic edits" with the exact words
 * of what is sent. Sharing needs sign-in; turning it off deletes everything shared (the server's consent route).
 */
import { useEffect, useRef, useState } from 'react';
import { version as appVersion } from '../../../package.json';
import { saveOneFile, unnamedPlaceWords } from '../../providers/v3Save';
import { clearHistory, exportHistoryJson, historyKeys, loadHistory, setLearningSwitches, useEditHistory } from './editHistory';
import { resetEditStyle } from '../../v2/engineClient/editStyleStore';
import { setSharing, sharingSwitchedOn, startSharing } from './editLearningShare';
import { T, say } from './text';

/**
 * Through the same saving as V3's other files (providers/v3Save.ts): the apps' Save dialog, browser downloads on the
 * web. Says it was saved only when it was: the Save dialog can be cancelled.
 */
async function saveText(name: string, text: string): Promise<string | null> {
  const result = await saveOneFile(new Blob([text], { type: 'application/json' }), name);
  if (!result.saved) return T.savedNothing;
  return result.where ? say('savedIn', { place: result.where }) : T[unnamedPlaceWords()];
}

export function EditLearningSection({ signedIn, onSignIn, onDone }: { signedIn: boolean; onSignIn: () => void; onDone: (text: string) => void }) {
  const { size, switches } = useEditHistory();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Offered only once the service says sharing is switched on (owner-approved storage and switch); still off per person.
  const [offered, setOffered] = useState(false);
  useEffect(() => { void loadHistory(); let live = true; void sharingSwitchedOn().then((on) => { if (live) setOffered(on); }); return () => { live = false; }; }, []);
  // Keyboard: the confirmation takes focus (on Cancel, the safe choice) and Escape closes it; focus then goes back to the
  // Delete button, or to the count once the history is gone and Delete is unavailable. Never lost to the top of the page.
  const deleteButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const countLine = useRef<HTMLParagraphElement>(null);
  const focusAfter = useRef<'delete' | 'count' | null>(null);
  useEffect(() => {
    if (confirming) { cancelButton.current?.focus(); return; }
    const target = focusAfter.current === 'count' ? countLine.current : focusAfter.current === 'delete' ? deleteButton.current : null;
    focusAfter.current = null;
    target?.focus();
  }, [confirming]);
  const closeConfirm = (then: 'delete' | 'count') => { focusAfter.current = then; setConfirming(false); };

  const share = async (on: boolean) => {
    setProblem(null);
    if (!signedIn) { setProblem(T.learnShareSignIn); return; }
    setBusy(true);
    const answer = await setSharing(on, historyKeys());
    setBusy(false);
    if (answer === 'signed-out') setProblem(T.learnShareSignIn);
    else if (answer === 'unavailable') setProblem(T.learnShareUnavailable);
    else if (answer === 'failed') setProblem(T.learnShareFailed);
  };

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-learning" data-testid="v3-learning">
      <h3 id="v3-set-learning">{T.learnHeading}</h3>
      <p className="v3-muted">{T.learnIntro}</p>
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={switches.learnFromEdits} data-testid="v3-learn-switch"
          onChange={(event) => setLearningSwitches({ learnFromEdits: event.currentTarget.checked })} />
        <span className="v3-switch-text"><span>{T.learnSwitch}</span><span className="v3-muted">{T.learnSwitchHint}</span></span>
        <span className="v3-switch-word" aria-hidden="true">{switches.learnFromEdits ? '✓' : ''}</span>
      </label>
      <p data-testid="v3-learn-count" ref={countLine} tabIndex={-1}>{say('learnCount', { count: size })}</p>
      <p className="v3-learn-actions">
        <button type="button" className="v3-shell-button" disabled={size === 0} data-testid="v3-learn-export"
          onClick={() => { void saveText('inflight-edit-history.json', exportHistoryJson(appVersion)).then((said) => { if (said) onDone(said); }); }}>{T.learnExport}</button>{' '}
        {!confirming && (
          <button type="button" ref={deleteButton} className="v3-shell-button" disabled={size === 0} data-testid="v3-learn-delete" onClick={() => setConfirming(true)}>{T.learnDelete}</button>
        )}
      </p>
      {confirming && (
        <div role="alertdialog" aria-labelledby="v3-learn-confirm" className="v3-learn-confirm"
          onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeConfirm('delete'); } }}>
          <p id="v3-learn-confirm">{T.learnDeleteConfirm}</p>
          <button type="button" className="v3-shell-button" data-testid="v3-learn-delete-confirm"
            onClick={() => { resetEditStyle(); void clearHistory().then(() => onDone(T.learnDeleted)); closeConfirm('count'); }}>{T.learnDelete}</button>{' '}
          <button type="button" ref={cancelButton} className="v3-shell-button" data-testid="v3-learn-delete-cancel" onClick={() => closeConfirm('delete')}>{T.cancel}</button>
        </div>
      )}

      {(offered || switches.shareEdits) && (
        <>
          <label className="v3-switch-row">
            <input type="checkbox" role="switch" checked={switches.shareEdits} disabled={busy} data-testid="v3-learn-share"
              onChange={(event) => { void share(event.currentTarget.checked); }} />
            <span className="v3-switch-text"><span>{T.learnShareSwitch}</span><span className="v3-muted">{T.learnShareHint}</span></span>
            <span className="v3-switch-word" aria-hidden="true">{switches.shareEdits ? '✓' : ''}</span>
          </label>
          <p className="v3-muted" data-testid="v3-learn-share-what">{T.learnShareWhat}</p>
          {switches.shareEdits && <p className="v3-muted">{T.learnShareOff}</p>}
          {problem && <p role="status">{problem}{problem === T.learnShareSignIn && !signedIn && <>{' '}<button type="button" className="v3-link-button" onClick={onSignIn}>{T.accountSignIn}</button></>}</p>}
        </>
      )}
    </section>
  );
}

/** Sharing runs only while it is switched on. */
export function useEditLearningSharing(on: boolean) {
  useEffect(() => (on ? startSharing() : undefined), [on]);
}
