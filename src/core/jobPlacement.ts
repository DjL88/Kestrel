/**
 * InFlight V4: where a heavy job runs (editing many picks, a big export). This computer is always the default and
 * always works offline. InFlight cloud is a choice the person makes for one job, never automatic, and only once it is
 * connected and the person has agreed that the photos in that job are uploaded. The UI says why in one line either way.
 * Pure: no network here. The cloud transport lives in src/providers (cloudJobTransport.ts) and is not wired in V4 yet.
 */

export type JobPlace = 'local' | 'cloud';
export type JobKind = 'edit-picks' | 'export';

export interface CloudState {
  /** Signed in and the cloud runner answers. */
  connected: boolean;
  /** The person agreed, for this project, that photos may be uploaded for cloud jobs. */
  consented: boolean;
  /** The browser or app is online. */
  online: boolean;
}

export interface PlacementInput {
  kind: JobKind;
  photos: number;
  /** Total megapixels in the job (sum over photos), when known. */
  megapixels?: number;
  cloud: CloudState;
  /** What the person chose for this job; local when they have not chosen. */
  chosen?: JobPlace;
}

export interface Placement {
  place: JobPlace;
  /** Whether the cloud option can be chosen right now. */
  cloudAvailable: boolean;
  /** One line on why the cloud is or is not available. */
  cloudNote: string;
  /** True when the job is big enough that the cloud would likely be quicker (shown as a plain hint, never a pop-up). */
  cloudWouldHelp: boolean;
}

/** Jobs at or over this many photos, or this many megapixels, are "large". */
export const LARGE_JOB_PHOTOS = 50;
export const LARGE_JOB_MEGAPIXELS = 1500;

export function placeJob({ photos, megapixels, cloud, chosen }: PlacementInput): Placement {
  const cloudAvailable = cloud.connected && cloud.consented && cloud.online;
  const cloudNote = !cloud.online ? 'Offline. Everything runs on this computer.'
    : !cloud.connected ? 'InFlight cloud is not connected in this prototype. Everything runs on this computer.'
      : !cloud.consented ? 'Photos are only uploaded if you agree for this project first.'
        : 'Photos in this job are uploaded, processed, then deleted from the cloud. Originals stay on this computer.';
  const cloudWouldHelp = photos >= LARGE_JOB_PHOTOS || (megapixels ?? 0) >= LARGE_JOB_MEGAPIXELS;
  return { place: chosen === 'cloud' && cloudAvailable ? 'cloud' : 'local', cloudAvailable, cloudNote, cloudWouldHelp };
}
