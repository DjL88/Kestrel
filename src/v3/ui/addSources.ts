/**
 * Add › "Add your photos": every way in, in the person's own order (owner's wireframe, "Add: one place to start"). Pure,
 * tested (addSources.test.ts).
 *
 * The ways are Add photos, Open folder (only where the device can pick folders), and one button for each drive connected
 * in Settings › Bring your own. The way used last comes first and is the main button. With no drive connected, Add shows
 * Add photos and Open folder, and a line to connect one. A drive is read only: InFlight lists, reads and keeps a link,
 * and never writes, moves or deletes anything there (src/providers/cloudPhotoSources.ts).
 */
import type { PhotoSourceKind } from '../../core/cloudPhotoSource';
import type { PhotoSourceState } from '../../providers/cloudPhotoSources';
import type { TextKey } from './text';

/** The drives Settings › Bring your own lists, in that order. */
export type DriveKind = PhotoSourceKind;
export const DRIVES: readonly DriveKind[] = ['googledrive', 'nas', 'dropbox', 'onedrive'];

/** The mark shown beside a drive (a NAS shows the network-drive mark). */
export const driveIcon = (kind: DriveKind) => (kind === 'nas' ? 'webdav' as const : kind);

/** Product names are never translated. */
export const SOURCE_NAME: Record<DriveKind, string> = { nas: 'NAS', dropbox: 'Dropbox', onedrive: 'OneDrive', googledrive: 'Google Drive' };

/** One way to add photos: this device's photos, a folder, or a connected drive. */
export type AddWay = 'photos' | 'folder' | DriveKind;

const isWay = (value: unknown, ways: readonly AddWay[]): value is AddWay => typeof value === 'string' && (ways as readonly string[]).includes(value);

/** The ways to show, the one used last first. A way that is no longer offered (a drive disconnected) is skipped. */
export function addWays(env: { canPickFolders: boolean; connected: readonly DriveKind[]; lastUsed: string | null; online?: boolean }): AddWay[] {
  const ways: AddWay[] = ['photos', ...(env.canPickFolders ? ['folder' as const] : []), ...DRIVES.filter((kind) => env.connected.includes(kind))];
  if (!isWay(env.lastUsed, ways)) return ways;
  // Offline is not proof a LAN drive is unreachable. Keep all routes visible, but do not
  // promote a remembered internet-only provider over local import while offline.
  if (env.online === false && env.lastUsed !== 'photos' && env.lastUsed !== 'folder' && env.lastUsed !== 'nas') return ways;
  return [env.lastUsed, ...ways.filter((way) => way !== env.lastUsed)];
}

/** Where the last-used way is kept on this device (a convenience: if storage is blocked, Add photos comes first). */
export const LAST_WAY_KEY = 'inflight.v3.addWay';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

export function readLastWay(store: Store | null = local()): string | null {
  try { return store?.getItem(LAST_WAY_KEY) ?? null; } catch { return null; }
}
export function saveLastWay(way: AddWay, store: Store | null = local()): void {
  try { store?.setItem(LAST_WAY_KEY, way); } catch { /* storage blocked: the order simply is not remembered */ }
}

/** A drive's row in Settings › Bring your own: what it says, and whether Connect or Disconnect is offered. */
export interface DriveRow { kind: DriveKind; state: PhotoSourceState; note: TextKey; action: 'connect' | 'disconnect' | null }

const DRIVE_NOTE: Record<PhotoSourceState, TextKey> = { unregistered: 'srcNotRegistered', phoneApp: 'srcPhoneApp', signedOut: 'driveNotConnected', signedIn: 'driveConnected' };

export function driveRows(states: Record<DriveKind, PhotoSourceState>): DriveRow[] {
  return DRIVES.map((kind) => {
    const state = states[kind];
    return { kind, state, note: DRIVE_NOTE[state], action: state === 'signedIn' ? 'disconnect' : state === 'signedOut' ? 'connect' : null };
  });
}
