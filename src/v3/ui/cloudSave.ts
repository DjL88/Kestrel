/**
 * Whether a Share save may use the cloud, and the confirmation it needs (pure apart from reading Settings; tested in
 * cloudSave.test.ts). The rules, in order:
 *
 * 1. Cloud processing is off unless the person switched it on in Settings and set a service address.
 * 2. The service must have answered `/v1/about`, and only the RAW photos of this save can go (the plan says why not).
 * 3. The cloud is used only when it is estimated clearly faster than this device, sending and receiving included
 *    (`breakEven`). Otherwise the save runs here, and the person is told why.
 * 4. The person confirms this save, for exactly these photos, with the consent words from processingTarget.ts.
 */
import {
  breakEven, confirmCloudJob, isLoopbackEndpoint, planProcessingJob, type BreakEven, type CloudJobConsent, type ProcessingFile, type ProcessingPlan,
  type ProcessingServiceAbout, type ProcessingSettings,
} from '../../core/processingTarget';
import type { V3CloudRoute, V3ExportFormat, V3Photo } from '../contract';

/** A service on this computer: nothing crosses a network (500 MB/s, a cautious figure for a local disk and loopback). */
export const LOOPBACK_BYTES_PER_SECOND = 500_000_000;

export interface CloudSaveInput {
  photos: readonly V3Photo[];
  file: V3ExportFormat;
  quality: number;
  settings: ProcessingSettings;
  service: ProcessingServiceAbout | null;
  /** Measured by an earlier cloud save, when known. */
  uplinkBytesPerSecond?: number | null;
}

export type CloudSaveDecision =
  | { use: 'device'; why: 'off' | 'blocked' | 'slower'; plan: ProcessingPlan | null; estimate: BreakEven | null }
  | { use: 'ask'; plan: ProcessingPlan; estimate: BreakEven };

export const filesOf = (photos: readonly V3Photo[]): ProcessingFile[] => photos.map((photo) => ({
  id: photo.id, name: photo.name, size: photo.size, isRaw: photo.kind === 'raw', pixels: photo.edit.pixels ?? null,
}));

export function decideCloudSave(input: CloudSaveInput): CloudSaveDecision {
  if (!input.settings.cloudEnabled || !input.settings.endpoint) return { use: 'device', why: 'off', plan: null, estimate: null };
  const local = isLoopbackEndpoint(input.settings.endpoint);
  const uplink = local ? LOOPBACK_BYTES_PER_SECOND : input.uplinkBytesPerSecond ?? undefined;
  const plan = planProcessingJob({
    kind: 'export', files: filesOf(input.photos), place: 'cloud', settings: input.settings, service: input.service,
    output: { format: input.file, longEdge: null, quality: input.quality / 100 }, uplinkBytesPerSecond: uplink,
  });
  if (plan.blocked || !input.service) return { use: 'device', why: 'blocked', plan, estimate: null };
  const estimate = breakEven({
    files: plan.run, output: plan.output, service: input.service, uplinkBytesPerSecond: uplink, downlinkBytesPerSecond: local ? LOOPBACK_BYTES_PER_SECOND : undefined,
  });
  if (!estimate.cloudFaster) return { use: 'device', why: 'slower', plan, estimate };
  return { use: 'ask', plan, estimate };
}

/** The engine's route for a confirmed save: exactly the confirmed photos, checked against Settings before each file. */
export function routeFor(
  plan: ProcessingPlan, consent: CloudJobConsent, service: ProcessingServiceAbout, endpoint: string,
  options: { token?: string | null; stillOn: () => boolean; onSent?: (bytes: number, ms: number) => void },
): V3CloudRoute {
  const confirmed = new Set(consent.fileIds);
  return {
    endpoint, service, photoIds: plan.run.map((file) => file.id).filter((id) => confirmed.has(id)),
    token: options.token ?? null, stillOn: options.stillOn, ...(options.onSent ? { onSent: options.onSent } : {}),
  };
}

export { confirmCloudJob };
