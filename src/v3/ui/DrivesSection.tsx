/**
 * Settings › Bring your own › Drives (owner's wireframe): connect Google Drive, a NAS (WebDAV), Dropbox or OneDrive once, read only, and each connected
 * drive gets its own button on Add (addSources.ts). Connect opens the service's own sign-in (the system browser in the
 * desktop app, a pop-up on the web); InFlight never sees the password, and the sign-in stays on this device. Disconnect
 * forgets it here; photos already added stay. Offline, Connect waits and says so. Where this build is not registered
 * with a service, or in the phone app, the row says so plainly instead of offering a sign-in that leads nowhere.
 */
import { useCallback, useId, useState, useSyncExternalStore, type FormEvent } from 'react';
import { ProviderIcon } from '../../components/ProviderIcon';
import {
  photoSourcesVersion, photoSourceState, signInToPhotoSource, signOutOfPhotoSource, subscribePhotoSources, type PhotoSourceState,
} from '../../providers/cloudPhotoSources';
import { isDesktopApp } from '../../providers/desktopShell';
import { connectNas, nasPasswordPlace, nasPlace, type NasProblem } from '../../providers/nasSource';
import { DRIVES, driveIcon, driveRows, SOURCE_NAME, type DriveKind } from './addSources';
import { T, say } from './text';
import { useOnline } from './useAccount';

/** Each drive's state now, re-read whenever a sign-in starts or ends anywhere in this window. */
export function useDriveStates(): Record<DriveKind, PhotoSourceState> {
  useSyncExternalStore(subscribePhotoSources, photoSourcesVersion, photoSourcesVersion);
  return Object.fromEntries(DRIVES.map((kind) => [kind, photoSourceState(kind)])) as Record<DriveKind, PhotoSourceState>;
}

export function DrivesSection() {
  const states = useDriveStates();
  const online = useOnline();
  const [status, setStatus] = useState<{ kind: DriveKind; text: 'srcSigningIn' | 'srcSignInFailed' } | null>(null);
  const [nasOpen, setNasOpen] = useState(false);
  const connect = useCallback(async (kind: DriveKind) => {
    setStatus({ kind, text: 'srcSigningIn' });
    try {
      await signInToPhotoSource(kind);
      setStatus(null);
    } catch {
      setStatus({ kind, text: 'srcSignInFailed' });
    }
  }, []);

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-drives" data-testid="v3-drives">
      <h3 id="v3-set-drives">{T.drivesHeading}</h3>
      <p className="v3-muted">{T.drivesNote}</p>
      <ul className="v3-plain-list v3-drive-list">
        {driveRows(states).map((row) => {
          const name = SOURCE_NAME[row.kind];
          const waiting = status?.kind === row.kind && status.text === 'srcSigningIn';
          const offline = !online && row.action === 'connect';
          const note = status?.kind === row.kind ? say(status.text, { name }) : offline ? say('driveOffline', { name }) : say(row.note, { name });
          return (
            <li key={row.kind} className="v3-drive" data-testid="v3-drive" data-drive={row.kind} data-state={row.state}>
              <span className="v3-source-icon" aria-hidden="true"><ProviderIcon kind={driveIcon(row.kind)} className="v3-source-mark" /></span>
              <span className="v3-source-text">
                <strong>{name}</strong>
                <span className="v3-muted" aria-live="polite" data-testid="v3-drive-note">{note}</span>
                {row.kind === 'nas' && row.state === 'signedIn' && <span className="v3-muted" data-testid="v3-nas-place">{nasPlace()?.url}</span>}
                {row.kind === 'googledrive' && row.action && (
                  <span className="v3-muted">{T.drivePickerNote}{isDesktopApp() ? '' : ` ${T.drivePickerHour}`}</span>
                )}
              </span>
              {row.action === 'connect' && (
                <button type="button" className="v3-shell-button" data-testid="v3-drive-connect" disabled={waiting || offline}
                  title={say('driveTipConnect', { name })} aria-label={`${T.driveConnect}: ${name}`} aria-expanded={row.kind === 'nas' ? nasOpen : undefined}
                  onClick={() => { if (row.kind === 'nas') setNasOpen((now) => !now); else void connect(row.kind); }}>
                  {T.driveConnect}
                </button>
              )}
              {row.kind === 'nas' && row.action === 'connect' && nasOpen && <NasForm onDone={() => setNasOpen(false)} />}
              {row.action === 'disconnect' && (
                <button type="button" className="v3-shell-button" data-testid="v3-drive-disconnect"
                  title={say('driveTipDisconnect', { name })} aria-label={`${T.driveDisconnect}: ${name}`}
                  onClick={() => { setStatus(null); signOutOfPhotoSource(row.kind); }}>
                  {T.driveDisconnect}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="v3-muted">{T.drivesNotYet}</p>
    </section>
  );
}

/**
 * A NAS: its WebDAV address, a user and a password, tried before anything is kept. Read only. The password goes to the
 * keychain in the desktop app, or this tab only in a browser, and the form says which; a browser also needs https and CORS.
 */
function NasForm({ onDone }: { onDone: () => void }) {
  const id = useId();
  const saved = nasPlace();
  const [url, setUrl] = useState(saved?.url ?? '');
  const [username, setUsername] = useState(saved?.username ?? '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<NasProblem[]>([]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const found = await connectNas({ url, username }, secret);
    setBusy(false);
    setProblems(found);
    if (found.length === 0) { setSecret(''); onDone(); }
  };
  return (
    <form className="v3-nas-form" onSubmit={(event) => { void submit(event); }} data-testid="v3-nas-form" aria-describedby={`${id}-where`}>
      <label className="v3-field">
        <span>{T.nasAddress}</span>
        <input type="url" inputMode="url" autoComplete="url" spellCheck={false} required value={url} placeholder="https://nas.local:5006/photo"
          aria-describedby={`${id}-hint`} onChange={(event) => setUrl(event.currentTarget.value)} data-testid="v3-nas-url" />
      </label>
      <p className="v3-muted" id={`${id}-hint`}>{T.nasAddressHint}</p>
      <label className="v3-field">
        <span>{T.nasUser}</span>
        <input autoComplete="username" spellCheck={false} required value={username} onChange={(event) => setUsername(event.currentTarget.value)} data-testid="v3-nas-user" />
      </label>
      <label className="v3-field">
        <span>{T.nasPassword}</span>
        <input type="password" autoComplete="current-password" required value={secret} onChange={(event) => setSecret(event.currentTarget.value)} data-testid="v3-nas-password" />
      </label>
      <p className="v3-muted" id={`${id}-where`}>{nasPasswordPlace() === 'keychain' ? T.nasKeychain : `${T.nasSession} ${T.nasBrowserNote}`}</p>
      {problems.length > 0 && (
        <ul className="v3-plain-list" role="alert" data-testid="v3-nas-problems">
          {problems.map((problem) => <li key={problem}>{T[problem]}</li>)}
        </ul>
      )}
      <div className="v3-own-ai-actions">
        <button type="submit" className="v3-shell-button" disabled={busy} data-testid="v3-nas-connect">{busy ? T.nasTesting : T.nasConnect}</button>
        <button type="button" className="v3-shell-button" onClick={onDone}>{T.cancel}</button>
      </div>
    </form>
  );
}
