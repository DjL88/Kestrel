import type { LiveShootSource } from './liveShootSettings';

/**
 * Shoot tethered (V3): where a live shoot stands, in states the UI can put into plain words, whichever way the frames
 * come in: a USB cable (InFlight's own PTP tether), camera Wi-Fi (the FTP inbox) or a folder a maker's app writes into.
 * Every source ends in the same place: each frame is written once into the shoot folder and imported from there, so
 * the originals are never moved. Pure: the provider (`src/providers/v3LiveShoot.ts`) reports, this decides.
 */

/**
 * - starting: opening the camera, the inbox or the folder.
 * - waiting: connected and waiting for the next shot.
 * - receiving: a frame is coming in now (being fetched over USB, or still being written into the folder).
 * - lost: the camera went away or the folder cannot be reached. The folder is still watched, so frames already on
 *   their way are not lost, and the shoot carries on when the camera or folder is back.
 */
export type LiveConnection = 'starting' | 'waiting' | 'receiving' | 'lost';

export interface LiveShootState {
  source: LiveShootSource;
  connection: LiveConnection;
  /** The camera as it names itself ("Nikon Z5_2"), when the source knows it (USB). */
  camera: string | null;
  /** The shoot folder's name (where every frame is written once). */
  folder: string;
  /** The full path of the shoot folder on this computer, when known (desktop app). */
  folderPath: string | null;
  /** Frames imported so far in this shoot. */
  frames: number;
  /** Frames seen in the folder but still being written. */
  arriving: number;
  /** The frame being fetched over USB, and how far along. */
  fetching: { name: string; received: number; total: number } | null;
  /** Why the connection was lost, as the camera link said it (null when not lost, or the folder simply went away). */
  lostReason: string | null;
  startedAt: number;
}

export function liveShootStarted(source: LiveShootSource, folder: string, folderPath: string | null, now: number, camera: string | null = null): LiveShootState {
  return { source, connection: 'starting', camera, folder, folderPath, frames: 0, arriving: 0, fetching: null, lostReason: null, startedAt: now };
}

/** The camera link's own state wins over the folder's: a lost camera stays lost until it is back. */
function settle(state: LiveShootState): LiveShootState {
  if (state.connection === 'lost' && state.lostReason !== null) return state;
  const connection: LiveConnection = state.fetching || state.arriving > 0 ? 'receiving' : 'waiting';
  return connection === state.connection ? state : { ...state, connection };
}

/** A look at the shoot folder (`watchHotFolder`'s status). `problem`: the folder cannot be reached just now. */
export function withFolderStatus(state: LiveShootState, status: { imported: number; arriving: number; problem: boolean }): LiveShootState {
  const next = { ...state, frames: Math.max(state.frames, status.imported), arriving: Math.max(0, status.arriving) };
  if (status.problem) return state.lostReason !== null ? next : { ...next, connection: 'lost', arriving: 0 };
  if (state.connection === 'lost' && state.lostReason === null) return settle({ ...next, connection: 'waiting' });
  return settle(next);
}

/** The USB tether's status (`runTether`'s `onStatus`). */
export function withTetherStatus(state: LiveShootState, status: { camera: string; fetching: { name: string; received: number; total: number } | null }): LiveShootState {
  return settle({ ...state, camera: status.camera || state.camera, fetching: status.fetching, lostReason: null, connection: state.connection === 'lost' ? 'waiting' : state.connection });
}

/** The camera link ended by itself, with the reason it gave (the folder is still watched). */
export function withCameraLost(state: LiveShootState, reason: string): LiveShootState {
  return { ...state, connection: 'lost', fetching: null, lostReason: reason || '' };
}

/**
 * The newest frame of this shoot in the photos, by the names the shoot added in order. A name can also belong to an
 * older photo of the project (a camera's numbers come round again), so the last photo with that name is taken.
 */
export function latestFrame(photos: readonly { id: string; name: string }[], names: readonly string[]): string | null {
  for (let n = names.length - 1; n >= 0; n--) {
    const name = names[n];
    for (let i = photos.length - 1; i >= 0; i--) if (photos[i].name === name) return photos[i].id;
  }
  return null;
}

/**
 * Should Choose move on to the newest frame? Only while the person is on the newest one (or on none): someone who
 * has gone back to look at an earlier frame is never pulled away from it.
 */
export function shouldFollow(selectedId: string | null, previousLatest: string | null): boolean {
  return selectedId === null || selectedId === previousLatest;
}
