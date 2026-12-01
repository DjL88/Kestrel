/**
 * A calm suggestion in Jobs, above the bar, while a heavy RAW job runs in a browser (or a big batch on a phone or
 * tablet): "About 9 min here, about 2 min with cloud processing (estimates)." It only points to Settings › Cloud
 * processing; it never switches anything on and never sends anything, and each batch is still confirmed on its own
 * consent card. "Not now" hides it for this window. The installed desktop app never shows it. The rule is
 * `cloudOffer` (src/core/cloudOffer.ts).
 */
import { useState } from 'react';
import { cloudOffer, minutesOf, type AppRuntime } from '../../core/cloudOffer';
import { currentRuntime } from '../../core/runtimeStoragePolicy';
import { readMeasuredUplink, readProcessingSettings } from '../../providers/processingSettings';
import type { V3Snapshot } from '../contract';
import { filesOf } from './cloudSave';
import { isEditing } from './filters';
import { T, say } from './text';

const HEAVY = new Set(['edit-best', 'export', 'share']);
const DISMISS_KEY = 'inflight.cloudOffer.notNow';

function dismissedNow(): boolean {
  try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
}

/** The RAW photos a heavy job is working on: the picks when there are any, else every photo. */
export function heavyRawFiles(snapshot: Pick<V3Snapshot, 'photos' | 'jobs'>) {
  const running = snapshot.jobs.some((job) => HEAVY.has(job.kind) && (job.status === 'running' || job.status === 'paused'))
    || snapshot.photos.some((photo) => photo.picked && isEditing(photo.edit.status));
  const picks = snapshot.photos.filter((photo) => photo.picked);
  const photos = (picks.length ? picks : snapshot.photos).filter((photo) => photo.kind === 'raw');
  return { running, files: filesOf(photos) };
}

export function CloudOfferCard({ snapshot, onSettings, runtime = currentRuntime() }: {
  snapshot: Pick<V3Snapshot, 'photos' | 'jobs'>;
  onSettings: () => void;
  runtime?: AppRuntime;
}) {
  const [dismissed, setDismissed] = useState(dismissedNow);
  const heavy = heavyRawFiles(snapshot);
  const offer = cloudOffer({
    runtime, settings: readProcessingSettings(), raws: heavy.files, heavyJobRunning: heavy.running,
    uplinkBytesPerSecond: readMeasuredUplink(), dismissed,
  });
  if (!offer) return null;
  const notNow = () => {
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* hidden for this render only */ }
    setDismissed(true);
  };
  return (
    <section className="v3-stage-consent v3-cloud-offer" aria-label={T.cloudOfferHeading} data-testid="v3-cloud-offer" data-runtime={runtime}>
      <strong>{T.cloudOfferHeading}</strong>
      <p data-testid="v3-cloud-offer-text">
        {say('cloudOfferText', { here: minutesOf(offer.deviceMs), cloud: minutesOf(offer.cloudMs) })}{' '}
        {runtime === 'mobile' ? T.cloudOfferWhyMobile : T.cloudOfferWhyBrowser}
      </p>
      <p className="v3-muted">{T.cloudOfferNothingSent}</p>
      <div className="v3-row-buttons">
        <button type="button" className="v3-shell-button" onClick={onSettings} data-testid="v3-cloud-offer-settings">{T.cloudOfferSettings}</button>
        <button type="button" className="v3-shell-button" onClick={notNow} data-testid="v3-cloud-offer-not-now">{T.cloudOfferNotNow}</button>
      </div>
    </section>
  );
}
