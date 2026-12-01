/**
 * Settings › Account › Drives and projects on your other devices (Pro; owner, 1 Dec 2026). Shown only when signed in and
 * the server offers it. On the free plan it says it is part of Pro, with no switch. Otherwise: one switch (off until the
 * person turns it on), what is kept and what never is, when it was last kept, and "Stop syncing and delete", which asks
 * first and leaves this device untouched. Also "Connect … to open these photos" for a project from another device.
 */
import { useState } from 'react';
import { ProviderIcon } from '../../components/ProviderIcon';
import { driveIcon, SOURCE_NAME, type DriveKind } from './addSources';
import { Icon } from './Icons';
import { T, say } from './text';
import type { AccountSyncView } from './useAccountSync';

export function SyncSection({ view }: { view: AccountSyncView }) {
  const [confirming, setConfirming] = useState(false);
  const [note, setNote] = useState<'syncDeleted' | 'syncFailed' | null>(null);
  if (view.standing === 'hidden') return null;
  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-sync" data-testid="v3-sync" data-standing={view.standing}>
      <h3 id="v3-set-sync">{T.syncHeading}</h3>
      {view.standing === 'notPro' ? <p className="v3-muted" data-testid="v3-sync-not-pro">{T.syncNotPro}</p> : (
        <>
          <label className="v3-switch-row">
            <input type="checkbox" role="switch" checked={view.on} data-testid="v3-sync-switch" aria-describedby="v3-sync-note"
              onChange={(event) => { setNote(null); view.setOn(event.currentTarget.checked); }} />
            <span className="v3-switch-text">
              <span>{T.syncSwitch}</span>
              <span className="v3-muted" id="v3-sync-note">{T.syncNote}</span>
            </span>
            <span className="v3-switch-word" aria-hidden="true">{view.on ? '✓' : ''}</span>
          </label>
          <ul className="v3-plain-list v3-muted" data-testid="v3-sync-kept">
            <li>{T.syncKept}</li>
            <li>{T.syncNeverKept}</li>
          </ul>
          {view.standing === 'offline' && view.on && <p className="v3-muted" role="status">{T.syncOffline}</p>}
          {view.on && view.last && <p className="v3-muted" data-testid="v3-sync-last">{say('syncLast', { when: new Date(view.last).toLocaleString() })}</p>}
          {confirming ? (
            <div role="group" aria-label={T.syncDelete} className="v3-confirm">
              <p>{T.syncDeleteConfirm}</p>
              <button type="button" className="v3-shell-button" data-testid="v3-sync-delete-yes"
                onClick={() => { setConfirming(false); void view.stopAndDelete().then((r) => setNote(r === 'ok' ? 'syncDeleted' : 'syncFailed')); }}>{T.syncDeleteYes}</button>
              <button type="button" className="v3-shell-button" onClick={() => setConfirming(false)} autoFocus>{T.cancel}</button>
            </div>
          ) : (
            <button type="button" className="v3-shell-button" data-testid="v3-sync-delete" onClick={() => setConfirming(true)}>{T.syncDelete}</button>
          )}
          {note && <p className="v3-muted" role="status" data-testid="v3-sync-result">{T[note]}</p>}
        </>
      )}
    </section>
  );
}

/** A reopened project from another device whose photos are in drives this device has not connected yet. */
export function ConnectToOpen({ kinds, onConnect }: { kinds: readonly DriveKind[]; onConnect: () => void }) {
  if (!kinds.length) return null;
  return (
    <div className="v3-card v3-connect-to-open" role="status" data-testid="v3-connect-to-open">
      {kinds.map((kind) => (
        <p key={kind} className="v3-row">
          <ProviderIcon kind={driveIcon(kind)} className="v3-source-mark" />
          <span>{say('connectToOpen', { name: SOURCE_NAME[kind] })}</span>
          <button type="button" className="v3-button v3-small" onClick={onConnect} data-testid="v3-connect-to-open-button">
            <Icon name="add" /><span>{say('connectToOpenButton', { name: SOURCE_NAME[kind] })}</span>
          </button>
        </p>
      ))}
    </div>
  );
}
