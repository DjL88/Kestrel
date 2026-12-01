/**
 * When InFlight may suggest cloud processing, calmly, in Jobs (owner, 1 Dec 2026: "I don't fully intend this to be a
 * browser app. More desktop, phone, tablet installs. If it is in browser then cloud processing is more suited there?").
 * Pure: no network, no storage.
 *
 * The suggestion is only words and a way to Settings. It never switches anything on and never sends anything: cloud
 * processing stays off until the person switches it on, and each batch is still confirmed on its own consent card. So:
 *
 * - only when a processing address is set and cloud processing is still off (once it is on, the consent card decides);
 * - only for a heavy job: several RAW photos being developed, edited or saved;
 * - in a plain browser: from a few RAW photos (a browser develops on one thread);
 * - in the installed desktop app: never (it develops natively on every core);
 * - in the phone or tablet app: only for a big batch (it saves the battery);
 * - only when the cloud is estimated clearly faster, sending and receiving included (`breakEven`), and the estimate is
 *   said as an estimate ("About 9 minutes here, about 2 minutes with cloud processing").
 *
 * Nothing about the service is fetched to make the estimate: with cloud processing off, the service is never contacted.
 */
import { breakEven, isLoopbackEndpoint, normaliseOutput, type ProcessingFile, type ProcessingSettings } from './processingTarget';

export type AppRuntime = 'browser' | 'desktop' | 'mobile';

/** A browser develops on one thread: from this many RAW photos, a suggestion can help. */
export const BROWSER_OFFER_MIN_RAWS = 4;
/** Phones and tablets: only a big batch (battery and heat), never a few photos. */
export const MOBILE_OFFER_MIN_RAWS = 20;
/** Without the service's own figures, assume it works on this many photos at once (a small instance, cautious). */
const ASSUMED_SERVICE_LANES = 4;
/** A service on this computer: nothing crosses a network. */
const LOOPBACK_BYTES_PER_SECOND = 500_000_000;

export interface CloudOfferInput {
  runtime: AppRuntime;
  settings: ProcessingSettings;
  /** The RAW photos the running job is working on. */
  raws: readonly ProcessingFile[];
  /** A heavy job is running now (developing, editing or saving photos). */
  heavyJobRunning: boolean;
  /** Measured by an earlier cloud save, when known. */
  uplinkBytesPerSecond?: number | null;
  /** The person chose "Not now" in this session. */
  dismissed: boolean;
}

export interface CloudOffer {
  deviceMs: number;
  cloudMs: number;
  files: number;
}

export function cloudOffer(input: CloudOfferInput): CloudOffer | null {
  if (input.dismissed || !input.heavyJobRunning) return null;
  if (!input.settings.endpoint || input.settings.cloudEnabled) return null;
  if (input.runtime === 'desktop') return null;
  const least = input.runtime === 'mobile' ? MOBILE_OFFER_MIN_RAWS : BROWSER_OFFER_MIN_RAWS;
  const raws = input.raws.filter((file) => file.isRaw && file.size > 0);
  if (raws.length < least) return null;
  const local = isLoopbackEndpoint(input.settings.endpoint);
  const estimate = breakEven({
    files: raws, output: normaliseOutput('export', { format: 'jpeg', longEdge: null, quality: 0.92 }),
    service: { concurrency: ASSUMED_SERVICE_LANES, msPerMegapixel: null },
    uplinkBytesPerSecond: local ? LOOPBACK_BYTES_PER_SECOND : input.uplinkBytesPerSecond ?? undefined,
    downlinkBytesPerSecond: local ? LOOPBACK_BYTES_PER_SECOND : undefined,
  });
  if (!estimate.cloudFaster) return null;
  return { deviceMs: estimate.deviceMs, cloudMs: estimate.cloudMs, files: raws.length };
}

/** Minutes for people: at least 1, rounded. */
export const minutesOf = (ms: number) => Math.max(1, Math.round(ms / 60_000));
