/**
 * Export › Send to a client for picks (owner-approved, 1 Dec 2026; Pro). Shown only when signed in and the server offers
 * it; on the free plan it says it is part of Pro. The sheet says, before anything goes, exactly what is sent: previews of
 * these photos (up to 2,048 px, no camera details or location) to InFlight's UK storage, deleted after the days chosen or
 * when the link is closed; originals never leave this device. Previews are made here by the engine's own export. Then
 * the link to copy, and Close this link. Links sent earlier are listed with Close.
 */
import { useCallback, useEffect, useState } from 'react';
import type { V3Engine, V3Photo } from '../../contract';
import {
  clientPicksStanding, closeLink, listLinks, PicksError, sendToClient, type ClientPhoto, type LinkSummary, type PicksStanding,
} from '../../../providers/clientPicksClient';
import { CLIENT_DAYS, CLIENT_PREVIEW_EDGE, clientLink, clientPhotoId, photosToSend, thumbSize, type ClientDays } from '../clientPicks';
import { Icon } from '../Icons';
import { Sheet } from '../Sheet';
import { T, say, type TextKey } from '../text';
import { appDateString } from '../displayFormat';
import { forgetLink, rememberLink } from '../clientPicksChoose';
import { useOnline } from '../useAccount';

const SITE = (import.meta.env?.VITE_KESTREL_SITE_URL as string | undefined) ?? (typeof location === 'undefined' ? '' : location.origin);

/** One photo's preview from the engine's own export (no camera details), and its small filmstrip picture. */
async function previewOf(engine: V3Engine, photo: V3Photo, signal: AbortSignal): Promise<ClientPhoto | null> {
  let jpeg: Blob | null = null;
  await engine.exportNow({
    photoIds: [photo.id], format: 'jpeg', longEdge: CLIENT_PREVIEW_EDGE, quality: 0.85, name: T.clientJobName,
    saveTo: { where: null, save: async (blob) => { jpeg = blob; } },
  }, () => undefined, signal);
  if (!jpeg) return null;
  let thumb: Blob | null = null;
  try {
    const bitmap = await createImageBitmap(jpeg);
    const size = thumbSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width; canvas.height = size.height;
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    thumb = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  } catch { thumb = null; }
  return { id: clientPhotoId(photo), preview: jpeg, thumb };
}

const ERROR_WORDS: Record<PicksError['reason'], TextKey> = {
  signedOut: 'clientErrSignIn', notPro: 'clientNotPro', off: 'clientErrOff', storage: 'clientErrStorage', offline: 'clientErrOffline', failed: 'clientErrFailed',
};

export function ClientPicks({ engine, photos, defaultName, projectId = null }: { engine: V3Engine; photos: readonly V3Photo[]; defaultName: string; projectId?: string | null }) {
  const online = useOnline();
  const [standing, setStanding] = useState<PicksStanding>('hidden');
  const [open, setOpen] = useState(false);
  useEffect(() => { let live = true; void clientPicksStanding().then((s) => { if (live) setStanding(s); }); return () => { live = false; }; }, [online]);
  if (standing === 'hidden' || standing === 'offline') return null;
  if (standing === 'notPro') return <p className="v3-muted v3-small" data-testid="v3-client-not-pro">{T.clientNotPro}</p>;
  return (
    <>
      <button type="button" className="v3-button" onClick={() => setOpen(true)} disabled={!photos.length} data-testid="v3-client-open" title={T.clientTip}
        aria-describedby={photos.length ? undefined : 'v3-client-reason'}>
        <Icon name="export" size={16} /> {T.clientButton}
      </button>
      {!photos.length && <span className="v3-muted v3-small" id="v3-client-reason" data-testid="v3-client-reason">{T.sendNothingToSend}</span>}
      {open && <ClientPicksSheet engine={engine} photos={photos} defaultName={defaultName} projectId={projectId} onClose={() => setOpen(false)} />}
    </>
  );
}

function ClientPicksSheet({ engine, photos, defaultName, projectId, onClose }: { engine: V3Engine; photos: readonly V3Photo[]; defaultName: string; projectId: string | null; onClose: () => void }) {
  const { send, left } = photosToSend(photos);
  const [name, setName] = useState(defaultName);
  const [days, setDays] = useState<ClientDays>(30);
  const [approval, setApproval] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [link, setLink] = useState<{ url: string; failed: number; galleryId: string } | null>(null);
  const [problem, setProblem] = useState<TextKey | null>(null);
  const [links, setLinks] = useState<LinkSummary[]>([]);
  const [copied, setCopied] = useState(false);
  const refresh = useCallback(() => { void listLinks().then(setLinks); }, []);
  useEffect(refresh, [refresh]);

  const go = async () => {
    setProblem(null);
    setProgress({ done: 0, total: send.length });
    const stop = new AbortController();
    async function* previews() { for (const photo of send) { const p = await previewOf(engine, photo, stop.signal); if (p) yield p; } }
    try {
      const sent = await sendToClient({ name: name.trim() || defaultName, days, allowFavourites: true, allowApproval: approval }, previews(), send.map(clientPhotoId),
        (done, total) => setProgress({ done, total }));
      // Remembered on this device only, so Choose can show this shoot's client picks.
      if (projectId) rememberLink(projectId, sent.galleryId);
      setLink({ url: clientLink(SITE, sent.linkToken), failed: send.length - sent.published, galleryId: sent.galleryId });
      refresh();
    } catch (error) {
      setProblem(ERROR_WORDS[error instanceof PicksError ? error.reason : 'failed']);
    } finally { setProgress(null); }
  };

  return (
    <Sheet open title={T.clientTitle} onClose={onClose} testId="v3-client-sheet">
      <div className="v3-client-picks">
        {!link && (
          <>
            <p data-testid="v3-client-count">{say('clientCount', { count: send.length })}{left ? ` ${say('clientLeft', { count: left })}` : ''}</p>
            <label className="v3-field"><span>{T.clientName}</span>
              <input value={name} maxLength={120} onChange={(event) => setName(event.currentTarget.value)} data-testid="v3-client-name" />
            </label>
            <label className="v3-field"><span>{T.clientDays}</span>
              <select value={days} onChange={(event) => setDays(Number(event.currentTarget.value) as ClientDays)} data-testid="v3-client-days">
                {CLIENT_DAYS.map((d) => <option key={d} value={d}>{say('clientDaysN', { count: d })}</option>)}
              </select>
            </label>
            <label className="v3-switch-row">
              <input type="checkbox" role="switch" checked={approval} onChange={(event) => setApproval(event.currentTarget.checked)} />
              <span className="v3-switch-text"><span>{T.clientApproval}</span><span className="v3-muted">{T.clientFavourites}</span></span>
            </label>
            <p className="v3-note" data-testid="v3-client-consent"><Icon name="shield" /> <span>{say('clientConsent', { count: send.length, days })}</span></p>
            {progress
              ? <p role="status" data-testid="v3-client-progress">{say('clientProgress', { done: progress.done, total: progress.total })}</p>
              : <button type="button" className="v3-primary" onClick={() => { void go(); }} disabled={!send.length} data-testid="v3-client-send">{say('clientSend', { count: send.length })}</button>}
          </>
        )}
        {problem && <p role="alert" data-testid="v3-client-problem">{T[problem]}</p>}
        {link && (
          <div data-testid="v3-client-link">
            <p>{T.clientSent}{link.failed ? ` ${say('clientSomeFailed', { count: link.failed })}` : ''}</p>
            <label className="v3-field"><span>{T.clientLinkLabel}</span>
              <input readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} data-testid="v3-client-link-url" />
            </label>
            <div className="v3-row">
              <button type="button" className="v3-button" onClick={() => { void navigator.clipboard?.writeText(link.url).then(() => setCopied(true), () => undefined); }}>{copied ? T.clientCopied : T.clientCopy}</button>
              <button type="button" className="v3-button v3-quiet" onClick={() => { void closeLink(link.galleryId).then(() => { forgetLink(link.galleryId); setLink(null); refresh(); }); }} data-testid="v3-client-close-new">{T.clientClose}</button>
            </div>
          </div>
        )}
        {links.length > 0 && (
          <section aria-labelledby="v3-client-links">
            <h4 id="v3-client-links" className="v3-small-heading">{T.clientLinksHeading}</h4>
            <ul className="v3-plain-list" data-testid="v3-client-links">
              {links.map((l) => (
                <li key={l.galleryId} className="v3-row">
                  <span>{say('clientLinkRow', { name: l.name, count: l.published, date: appDateString(l.expiresAtMs) })}</span>
                  <button type="button" className="v3-button v3-small v3-quiet" onClick={() => { void closeLink(l.galleryId).then(() => { forgetLink(l.galleryId); refresh(); }); }}>{T.clientClose}</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Sheet>
  );
}
