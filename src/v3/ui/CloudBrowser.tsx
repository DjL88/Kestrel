/**
 * Add › Dropbox or OneDrive: look through the person's folders and choose photos, opened where they are. A side sheet
 * (a full sheet on a phone): where you are, Up, the folders, then the photos with a tick box each. The choice is kept
 * while moving between folders, and "Add chosen photos" hands links to the engine (cloudPhotoSources.ts reads each
 * original from the service only when it is needed). Nothing in the service is changed. Errors are said in words with
 * Try again; never a silent empty list.
 */
import { useEffect, useMemo, useState } from 'react';
import { crumbs, parentOf, type CloudListing, type CloudPhoto, type PhotoSourceKind } from '../../core/cloudPhotoSource';
import { cloudLinkedFile, listCloudFolder, SourceError, signInToPhotoSource, signOutOfPhotoSource } from '../../providers/cloudPhotoSources';
import type { V3LinkedFile } from '../contract';
import { Icon } from './Icons';
import { Sheet } from './Sheet';
import { T, say, type TextKey } from './text';

const ERROR_TEXT: Record<SourceError['reason'], TextKey> = {
  signIn: 'browseErrSignIn', offline: 'browseErrOffline', busy: 'browseErrBusy', notFound: 'browseErrGone', changed: 'browseErrFailed', failed: 'browseErrFailed',
};

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(bytes >= 10_000_000 ? 0 : 1);

export function CloudBrowser({ kind, name, open, onClose, onAdd, onSignedOut }: {
  kind: PhotoSourceKind;
  /** The product name, never translated. */
  name: string;
  open: boolean;
  onClose: () => void;
  onAdd: (files: V3LinkedFile[]) => void;
  /** Signed out here, or the service asked to sign in again. */
  onSignedOut?: () => void;
}) {
  const [path, setPath] = useState('/');
  const [listing, setListing] = useState<CloudListing | null>(null);
  const [error, setError] = useState<SourceError['reason'] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<Map<string, CloudPhoto>>(() => new Map());

  useEffect(() => {
    if (!open) return undefined;
    let stale = false;
    setListing(null);
    setError(null);
    listCloudFolder(kind, path).then(
      (result) => { if (!stale) setListing(result); },
      (failure: unknown) => {
        if (stale) return;
        const reason = failure instanceof SourceError ? failure.reason : 'failed';
        setError(reason);
        if (reason === 'signIn') onSignedOut?.();
      },
    );
    return () => { stale = true; };
  }, [kind, path, open, attempt, onSignedOut]);

  const trail = useMemo(() => crumbs(path, name), [path, name]);
  const toggle = (photo: CloudPhoto) => setChosen((now) => {
    const next = new Map(now);
    if (next.has(photo.path)) next.delete(photo.path); else next.set(photo.path, photo);
    return next;
  });
  const allHere = () => setChosen((now) => { const next = new Map(now); for (const photo of listing?.photos ?? []) next.set(photo.path, photo); return next; });
  const add = () => {
    onAdd([...chosen.values()].map((photo) => cloudLinkedFile(kind, photo)));
    setChosen(new Map());
    onClose();
  };
  const signOut = () => { signOutOfPhotoSource(kind); setChosen(new Map()); onSignedOut?.(); onClose(); };
  /** The service asked to sign in again: its own window, then this folder again. */
  const [signingIn, setSigningIn] = useState(false);
  const signInAgain = async () => {
    setSigningIn(true);
    try { await signInToPhotoSource(kind); setAttempt((n) => n + 1); } catch { /* the message stays; Try again is still there */ }
    setSigningIn(false);
  };

  return (
    <Sheet open={open} title={say('browseTitle', { name })} onClose={onClose} testId="v3-cloud-browser" wide>
      <div className="v3-cloud-browser" data-source={kind}>
        <p className="v3-muted">{say('browseNote', { name })}</p>
        <nav aria-label={T.browseWhere} className="v3-cloud-crumbs" data-testid="v3-cloud-crumbs">
          <ol>
            {trail.map((crumb, i) => (
              <li key={crumb.path}>
                {i === trail.length - 1
                  ? <strong aria-current="location">{crumb.name}</strong>
                  : <button type="button" className="v3-link-button" onClick={() => setPath(crumb.path)}>{crumb.name}</button>}
              </li>
            ))}
          </ol>
        </nav>
        <div className="v3-row">
          <button type="button" className="v3-button v3-small" disabled={path === '/'} onClick={() => setPath(parentOf(path))} data-testid="v3-cloud-up">
            <Icon name="left" /><span>{T.browseUp}</span>
          </button>
        </div>

        <div aria-live="polite" className="v3-cloud-status">
          {!listing && !error && <p className="v3-muted" data-testid="v3-cloud-loading">{T.browseLoading}</p>}
          {error && (
            <p role="alert" data-testid="v3-cloud-error">
              <Icon name="warning" /> <span>{error === 'signIn' && kind === 'nas' ? T.nasErrLogin : say(ERROR_TEXT[error], { name })}</span>{' '}
              {error === 'signIn' && kind === 'nas'
                ? null
                : error === 'signIn'
                ? <button type="button" className="v3-button v3-small" disabled={signingIn} onClick={() => { void signInAgain(); }} data-testid="v3-cloud-sign-in-again">{T.srcSignIn}</button>
                : <button type="button" className="v3-button v3-small" onClick={() => setAttempt((n) => n + 1)}>{T.browseRetry}</button>}
            </p>
          )}
        </div>

        {listing && (
          <>
            {listing.folders.length === 0 && listing.photos.length === 0 && <p className="v3-muted" data-testid="v3-cloud-empty">{T.browseEmpty}</p>}
            {listing.folders.length > 0 && (
              <ul className="v3-cloud-folders" data-testid="v3-cloud-folders">
                {listing.folders.map((folder) => (
                  <li key={folder.path}>
                    <button type="button" className="v3-cloud-folder" onClick={() => setPath(folder.path)} data-testid="v3-cloud-folder">
                      <Icon name="folder" /><span>{folder.name}</span><Icon name="right" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {listing.photos.length > 0 && (
              <>
                <div className="v3-row">
                  <button type="button" className="v3-button v3-small" onClick={allHere} data-testid="v3-cloud-all">{T.browseAllHere}</button>
                </div>
                <ul className="v3-cloud-photos" data-testid="v3-cloud-photos">
                  {listing.photos.map((photo) => (
                    <li key={photo.path}>
                      <label className="v3-cloud-photo">
                        <input type="checkbox" checked={chosen.has(photo.path)} onChange={() => toggle(photo)} data-testid="v3-cloud-photo" />
                        <span className="v3-cloud-photo-name">{photo.name}</span>
                        <span className="v3-muted">{say('browseSize', { size: megabytes(photo.size) })}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {listing.others > 0 && <p className="v3-muted">{say('browseOthers', { count: listing.others })}</p>}
          </>
        )}

        <div className="v3-cloud-actions">
          <span data-testid="v3-cloud-chosen">{say('browseChosen', { count: chosen.size })}</span>
          {chosen.size > 0 && <button type="button" className="v3-button v3-quiet v3-small" onClick={() => setChosen(new Map())}>{T.browseClear}</button>}
          <button type="button" className="v3-primary" disabled={chosen.size === 0} onClick={add} data-testid="v3-cloud-add">
            <Icon name="add" /><span>{T.browseAdd}</span>
          </button>
          <button type="button" className="v3-button v3-quiet v3-small" onClick={signOut} title={say('browseTipSignOut', { name })} data-testid="v3-cloud-sign-out">
            {T.browseSignOut}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
