/**
 * Share › Share this project on your Google Drive (owner decision, 1 Dec 2026; Pro). Hidden unless the server's
 * `collaboration` switch is on, and it is off in production. The project goes to a folder on the person's own Drive,
 * never to InFlight's servers. Before anything goes, the sheet says exactly what goes: previews of these photos (up to
 * 2,048 px, no camera details or location) and their picks and stars. Originals never leave this device.
 *
 * Then: the people list is Google's own (Drive decides who can see and change the folder), and Invite asks Google to
 * share it and send its own email. A refusal is said in plain words with Google's own message, so an organisation's
 * rule is shown as theirs. Access is shown in words, never by colour alone.
 */
import { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { V3Engine, V3Photo } from '../../contract';
import {
  inviteChoices, nextStamp, applyChoice, type ChoiceState, type DriveAccess, type DrivePerson, type DriveRefusalKind, type InviteAccess, type Stamp,
} from '../../../core/driveCollab';
import { photoSourceState, photoSourcesVersion, sourceAccessToken, subscribePhotoSources } from '../../../providers/cloudPhotoSources';
import {
  DriveShareError, drivePeople, driveShareStanding, inviteToDrive, shareToDrive, type DriveDeps, type DriveShareStanding, type SharePhoto,
} from '../../../providers/driveShareGoogle';
import { clientPhotoId, photosToSend } from '../clientPicks';
import { Icon } from '../Icons';
import { Sheet } from '../Sheet';
import { T, say, type TextKey } from '../text';
import { useOnline } from '../useAccount';

const SITE = (import.meta.env?.VITE_KESTREL_SITE_URL as string | undefined) ?? (typeof location === 'undefined' ? '' : location.origin);
const PREVIEW_EDGE = 2048;

const deps: DriveDeps = { token: () => sourceAccessToken('googledrive') };

/** This device's id in the folder (its own changes file), and each project's folder on Drive. Kept on this device only. */
const NODE_KEY = 'inflight.driveShare.node';
const FOLDERS_KEY = 'inflight.driveShare.folders';
function deviceNode(): string {
  try {
    const kept = localStorage.getItem(NODE_KEY);
    if (kept && /^[A-Za-z0-9_-]{8,40}$/.test(kept)) return kept;
    const made = `dev-${[...crypto.getRandomValues(new Uint8Array(9))].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    localStorage.setItem(NODE_KEY, made);
    return made;
  } catch { return 'dev-unsaved-device'; }
}
function folderFor(projectId: string | null): string | null {
  if (!projectId) return null;
  try { return (JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? '{}') as Record<string, string>)[projectId] ?? null; } catch { return null; }
}
function rememberFolder(projectId: string | null, folderId: string) {
  if (!projectId) return;
  try { localStorage.setItem(FOLDERS_KEY, JSON.stringify({ ...(JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? '{}') as Record<string, string>), [projectId]: folderId })); } catch { /* this device only */ }
}

const REFUSAL_WORDS: Record<DriveRefusalKind, TextKey> = {
  signIn: 'driveShareErrSignIn', organisation: 'driveShareErrOrg', rateLimit: 'driveShareErrRate', notAllowed: 'driveShareErrNotAllowed',
  notFound: 'driveShareErrNotFound', offline: 'driveShareErrOffline', badEmail: 'driveShareErrEmail', failed: 'driveShareErrFailed',
};
const ACCESS_KEY: Record<DriveAccess, TextKey> = { owner: 'driveShareOwner', edit: 'driveShareEdit', pick: 'driveSharePick', view: 'driveShareView' };
const where = () => `${T.settingsTitle} › ${T.drivesHeading}`;

/** This device's own picks and stars for these photos, stamped so later changes from anyone merge the same everywhere. */
export function firstChoices(photos: readonly Pick<V3Photo, 'name' | 'size' | 'exif' | 'decision' | 'rating'>[], node: string, nowMs: number): ChoiceState {
  let state: ChoiceState = {};
  let stamp: Stamp | null = null;
  for (const photo of photos) {
    const key = clientPhotoId(photo);
    if (photo.decision) { stamp = nextStamp(stamp, nowMs, node); state = applyChoice(state, key, 'pick', photo.decision === 'keep' ? 'pick' : 'reject', stamp); }
    if (photo.rating > 0) { stamp = nextStamp(stamp, nowMs, node); state = applyChoice(state, key, 'stars', photo.rating, stamp); }
  }
  return state;
}

async function previewOf(engine: V3Engine, photo: V3Photo, signal: AbortSignal): Promise<{ jpeg: Blob; width: number; height: number } | null> {
  let jpeg: Blob | null = null;
  await engine.exportNow({
    photoIds: [photo.id], format: 'jpeg', longEdge: PREVIEW_EDGE, quality: 0.85, name: T.driveShareJobName,
    saveTo: { where: null, save: async (blob) => { jpeg = blob; } },
  }, () => undefined, signal);
  if (!jpeg) return null;
  try {
    const bitmap = await createImageBitmap(jpeg);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return { jpeg, ...size };
  } catch { return null; }
}

export function DriveShare({ engine, photos, projectId, projectTitle }: { engine: V3Engine; photos: readonly V3Photo[]; projectId: string | null; projectTitle: string }) {
  const online = useOnline();
  const [standing, setStanding] = useState<DriveShareStanding>('hidden');
  const [open, setOpen] = useState(false);
  useSyncExternalStore(subscribePhotoSources, photoSourcesVersion, photoSourcesVersion);
  const connected = photoSourceState('googledrive') === 'signedIn';
  useEffect(() => { let live = true; void driveShareStanding().then((s) => { if (live) setStanding(s); }); return () => { live = false; }; }, [online]);
  if (standing === 'hidden') return null;
  if (standing === 'notPro') return <p className="v3-muted v3-small" data-testid="v3-drive-share-not-pro">{T.driveShareNotPro}</p>;
  if (!connected) return <p className="v3-muted v3-small" data-testid="v3-drive-share-connect">{say('driveShareConnect', { where: where() })}</p>;
  return (
    <>
      <button type="button" className="v3-button" onClick={() => setOpen(true)} disabled={!photos.length && !folderFor(projectId)} data-testid="v3-drive-share-open" title={T.driveShareTip}
        aria-describedby={!photos.length && !folderFor(projectId) ? 'v3-drive-share-reason' : undefined}>
        <Icon name="folder" size={16} /> {T.driveShareButton}
      </button>
      {!photos.length && !folderFor(projectId) && <span className="v3-muted v3-small" id="v3-drive-share-reason" data-testid="v3-drive-share-reason">{T.sendNothingToSend}</span>}
      {open && <DriveShareSheet engine={engine} photos={photos} projectId={projectId} projectTitle={projectTitle} onClose={() => setOpen(false)} />}
    </>
  );
}

function DriveShareSheet({ engine, photos, projectId, projectTitle, onClose }: { engine: V3Engine; photos: readonly V3Photo[]; projectId: string | null; projectTitle: string; onClose: () => void }) {
  const { send } = photosToSend(photos);
  const [folderId, setFolderId] = useState<string | null>(() => folderFor(projectId));
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [stopper, setStopper] = useState<AbortController | null>(null);
  const [someFailed, setSomeFailed] = useState(0);
  const [problem, setProblem] = useState<{ words: TextKey; theirs: string | null } | null>(null);
  const [people, setPeople] = useState<DrivePerson[]>([]);
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState<InviteAccess>('edit');
  const [invited, setInvited] = useState<string | null>(null);
  const emailId = useId();
  const accessId = useId();
  const title = projectTitle.trim() || T.driveShareTitle;

  const fail = (error: unknown) => {
    const refusal = error instanceof DriveShareError ? error.refusal : { kind: 'failed' as const, theirs: null };
    setProblem({ words: REFUSAL_WORDS[refusal.kind], theirs: refusal.theirs });
  };
  const refresh = useCallback(async (id: string) => { try { setPeople(await drivePeople(id, deps)); } catch (error) { fail(error); } }, []);
  useEffect(() => { if (folderId) void refresh(folderId); }, [folderId, refresh]);

  const start = async () => {
    setProblem(null);
    const stop = new AbortController();
    setStopper(stop);
    setProgress({ done: 0, total: send.length });
    const node = deviceNode();
    const shared: SharePhoto[] = send.map((photo) => ({ key: clientPhotoId(photo), name: photo.name, preview: () => previewOf(engine, photo, stop.signal) }));
    try {
      const result = await shareToDrive({ projectId: projectId ?? 'project', name: title, createdBy: '', node, nowMs: Date.now() }, shared,
        firstChoices(send, node, Date.now()), (done, total) => setProgress({ done, total }), deps, stop.signal);
      rememberFolder(projectId, result.folderId);
      setFolderId(result.folderId);
      setSomeFailed(result.failed.length);
    } catch (error) { fail(error); } finally { setProgress(null); setStopper(null); }
  };

  const invite = async () => {
    if (!folderId) return;
    setProblem(null); setInvited(null);
    try {
      await inviteToDrive(folderId, email, access, title, SITE, deps);
      setInvited(email.trim());
      setEmail('');
      await refresh(folderId);
    } catch (error) { fail(error); }
  };

  return (
    <Sheet open title={T.driveShareTitle} onClose={onClose} testId="v3-drive-share-sheet">
      <div className="v3-client-picks">
        {!folderId && (
          <>
            <p className="v3-note" data-testid="v3-drive-share-consent"><Icon name="shield" /> <span>{say('driveShareConsent', { count: send.length })}</span></p>
            {progress
              ? (
                <div className="v3-row">
                  <p role="status" data-testid="v3-drive-share-progress">{say('driveShareProgress', { done: progress.done, total: progress.total })}</p>
                  <button type="button" className="v3-button v3-quiet" onClick={() => stopper?.abort()} data-testid="v3-drive-share-stop">{T.driveShareStop}</button>
                </div>
              )
              : <button type="button" className="v3-primary" onClick={() => { void start(); }} disabled={!send.length} data-testid="v3-drive-share-start">{say('driveShareStart', { count: send.length })}</button>}
          </>
        )}
        {problem && (
          <p role="alert" data-testid="v3-drive-share-problem">
            {problem.words === 'driveShareErrSignIn' ? say('driveShareErrSignIn', { where: where() }) : T[problem.words]}
            {problem.theirs ? ` ${say('driveShareTheySaid', { message: problem.theirs })}` : ''}
          </p>
        )}
        {folderId && (
          <>
            <p data-testid="v3-drive-share-done"><Icon name="tick" /> {T.driveShareDone}{someFailed ? ` ${say('driveShareSomeFailed', { count: someFailed })}` : ''}</p>
            <section aria-labelledby="v3-drive-share-people">
              <h4 id="v3-drive-share-people" className="v3-small-heading">{T.driveSharePeople}</h4>
              <p className="v3-muted v3-small">{T.driveSharePeopleNote}</p>
              <ul className="v3-plain-list" data-testid="v3-drive-share-people">
                {people.map((p) => (
                  <li key={p.permissionId} className="v3-row">
                    <span>{p.name}{p.email && p.email !== p.name ? ` (${p.email})` : ''}</span>
                    <span className="v3-muted" data-access={p.access}>{T[ACCESS_KEY[p.access]]}</span>
                  </li>
                ))}
              </ul>
            </section>
            <form className="v3-row" onSubmit={(event) => { event.preventDefault(); void invite(); }}>
              <label className="v3-field" htmlFor={emailId}><span>{T.driveShareEmail}</span>
                <input id={emailId} type="email" autoComplete="email" value={email} maxLength={254} onChange={(event) => setEmail(event.currentTarget.value)} data-testid="v3-drive-share-email" />
              </label>
              <label className="v3-field" htmlFor={accessId}><span>{T.driveShareTheyCan}</span>
                <select id={accessId} value={access} onChange={(event) => setAccess(event.currentTarget.value as InviteAccess)} data-testid="v3-drive-share-access">
                  {inviteChoices('googledrive').map((a) => <option key={a} value={a}>{T[ACCESS_KEY[a]]}</option>)}
                </select>
              </label>
              <button type="submit" className="v3-button" disabled={!email.trim()} data-testid="v3-drive-share-invite">{T.driveShareInvite}</button>
            </form>
            {invited && <p role="status" data-testid="v3-drive-share-invited">{say('driveShareInvited', { email: invited })}</p>}
          </>
        )}
      </div>
    </Sheet>
  );
}
