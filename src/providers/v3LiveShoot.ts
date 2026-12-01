/**
 * Shoot tethered in V3: one start for the three ways frames come in during a photoshoot, all ending in the same live
 * pipeline. Each frame is written once into the shoot folder (by InFlight's USB tether, its camera Wi-Fi FTP inbox, or a
 * maker's own app), the folder is watched (`watchHotFolder`), and each finished frame is handed to V3's import, so it
 * is measured and sorted in Choose like any other photo. Nothing here ever moves, renames or rewrites a frame, and
 * nothing asks the camera to delete, format or change anything.
 *
 * Reuses V2's providers as they are: `usbTether.ts` (PTP over USB, `src/core/ptp*.ts`), `ftpInbox.ts` and
 * `hotFolderWatch.ts`. Desktop app on a computer for USB and camera Wi-Fi; a folder also in browsers that can keep one
 * open (Chrome, Edge). Not verified on a camera yet: the V3 card says so.
 */
import type { V3LinkedFile } from '../v3/contract';
import { liveShootStarted, withCameraLost, withFolderStatus, withTetherStatus, type LiveShootState } from '../core/liveShoot';
import { ftpCredentials, type LiveShootSource } from '../core/liveShootSettings';
import { nameOfPath } from '../v3/engine/locations';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { canReceiveFromCamera, startFtpInbox, stopFtpInbox, type FtpInbox } from './ftpInbox';
import { canWatchFolder, chooseHotFolder, desktopHotFolder, watchHotFolder, type HotFolderSource } from './hotFolderWatch';
import type { PickedPhoto } from './linkedOriginals';
import type { CameraControls } from '../core/ptpControl';
import { canTetherUsb, startUsbTether, type UsbTether } from './usbTether';
import { canTetherWifi, startWifiTether } from './wifiTether';
import { canLinkFiles, linkedFile } from './v3LinkedFiles';

/** Which sources this device can start. A phone or tablet app has none yet (no USB host or FTP inbox there). */
export function liveShootSources(): Record<LiveShootSource, boolean> {
  const computerApp = isDesktopApp() && !isMobileShell();
  return {
    usb: computerApp && canTetherUsb(),
    wifi: computerApp && canTetherWifi(),
    ftp: computerApp && canReceiveFromCamera(),
    folder: (computerApp || !isDesktopApp()) && canWatchFolder(),
  };
}

export const canShootTethered = () => Object.values(liveShootSources()).some(Boolean);

export interface LiveShootHandle {
  source: LiveShootSource;
  /** The camera Wi-Fi inbox's settings (what to type into the camera), while it runs. */
  ftp: FtpInbox | null;
  /** USB or Wi-Fi link: open the camera again into the same shoot folder after it went away (cable knocked, out of range). */
  reconnect: (() => Promise<'noCamera' | boolean>) | null;
  /** USB or Wi-Fi link: remote control of the connected camera, while connected; null otherwise. */
  controls(): CameraControls | null;
  stop(): void;
}

export interface LiveShootCallbacks {
  /** New finished frames, oldest first. Resolves false when they cannot be taken now: they are offered again. */
  onFrames(files: (File | V3LinkedFile)[]): boolean | Promise<boolean>;
  onState(state: LiveShootState): void;
  now?: () => number;
}

const deviceStorage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

/** A frame for V3's import: linked where it is on the desktop app (when linking is on), else its bytes. */
async function toImport(photo: PickedPhoto): Promise<File | V3LinkedFile> {
  if (photo.path && canLinkFiles()) return linkedFile({ path: photo.path, name: nameOfPath(photo.path), size: photo.size, lastModified: photo.lastModified });
  return photo.read();
}

/**
 * Start a live shoot. Asks for the shoot folder (USB, camera Wi-Fi) or the folder to watch. Null when the person
 * cancels; 'noCamera' when USB finds no camera. Throws with a readable reason when the camera or inbox cannot start.
 */
export async function startLiveShoot(source: LiveShootSource, callbacks: LiveShootCallbacks, options: { address?: string; folder?: string | null } = {}): Promise<LiveShootHandle | 'noCamera' | null> {
  const now = callbacks.now ?? Date.now;
  const watch = new AbortController();
  let state: LiveShootState | null = null;
  const report = (next: LiveShootState) => { state = next; if (!watch.signal.aborted) callbacks.onState(next); };

  const watchFolder = (folder: HotFolderSource) => watchHotFolder(folder, {
    signal: watch.signal,
    onReady: async (photos) => {
      const files = await Promise.all(photos.map((photo) => toImport(photo).catch(() => null)));
      const ready = files.filter((file): file is File | V3LinkedFile => file !== null);
      // A frame that could not be read is offered again on the next look, never dropped.
      if (ready.length < photos.length) return false;
      return callbacks.onFrames(ready);
    },
    onStatus: (status) => { if (state) report(withFolderStatus(state, status)); },
  });

  if (source === 'folder') {
    const folder = await chooseHotFolder();
    if (!folder) return null;
    report(liveShootStarted('folder', folder.name, null, now()));
    watchFolder(folder);
    return { source, ftp: null, reconnect: null, controls: () => null, stop: () => watch.abort() };
  }

  if (source === 'ftp') {
    const inbox = await startFtpInbox(ftpCredentials(deviceStorage()), options.folder ?? undefined);
    if (!inbox) return null;
    const folder = desktopHotFolder(inbox.folder);
    report(liveShootStarted('ftp', folder.name, inbox.folder, now()));
    watchFolder(folder);
    return { source, ftp: inbox, reconnect: null, controls: () => null, stop: () => { watch.abort(); void stopFtpInbox(); } };
  }

  // USB or the camera's Wi-Fi link (PTP/IP): the tether saves each frame into the shoot folder; the folder watch imports it.
  const startCamera = (onStatus: (status: { camera: string; fetching: { name: string; received: number; total: number } | null }) => void, folder?: string): Promise<UsbTether | 'noCamera' | null> =>
    source === 'wifi' ? startWifiTether(options.address ?? '', onStatus, folder) : startUsbTether(onStatus, folder);
  let tether: UsbTether | null = null;
  const follow = (next: UsbTether) => {
    tether = next;
    void next.ended.then((reason) => {
      if (tether !== next || watch.signal.aborted) return;
      tether = null;
      if (state) report(withCameraLost(state, reason ?? ''));
    });
  };
  const onStatus = (status: { camera: string; fetching: { name: string; received: number; total: number } | null }) => {
    if (state) report(withTetherStatus(state, status));
  };
  const first = await startCamera(onStatus, options.folder ?? undefined);
  if (first === 'noCamera' || first === null) return first;
  const folder = desktopHotFolder(first.folder);
  report(liveShootStarted(source, folder.name, first.folder, now(), first.camera));
  follow(first);
  watchFolder(folder);
  return {
    source,
    ftp: null,
    reconnect: async () => {
      if (watch.signal.aborted) return false;
      tether?.stop();
      const again = await startCamera(onStatus, first.folder);
      if (again === 'noCamera') return 'noCamera';
      if (!again) return false;
      if (watch.signal.aborted) { again.stop(); return false; }
      follow(again);
      if (state) report(withTetherStatus(state, { camera: again.camera, fetching: null }));
      return true;
    },
    controls: () => (watch.signal.aborted ? null : (tether as UsbTether | null)?.controls() ?? null),
    stop: () => { watch.abort(); tether?.stop(); tether = null; },
  };
}
