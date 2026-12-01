import { newPtpIpGuid, ptpIpTransport, type ByteStream } from '../core/ptpIp';
import { cameraControls, type CameraControls } from '../core/ptpControl';
import { runTether, type TetherStatus } from '../core/ptpTether';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { PHOTO_EXTENSION_SET } from './hotFolderWatch';
import type { UsbTether } from './usbTether';

/**
 * Tethered shooting over Wi-Fi (desktop app): the camera's own PTP/IP link (port 15740), the same PTP and the same
 * tether as over USB (`src/core/ptpIp.ts`, `ptpTether.ts`). Nikon and Canon EOS bodies offer it as their Wi-Fi "connect
 * to a computer" mode. No maker software, no account, nothing leaves the local network: the desktop link only connects
 * to private, link-local or loopback addresses (src-tauri/src/ptp_ip.rs). Each new frame is saved into the shoot folder
 * and the hot-folder watch imports it, exactly as with USB.
 *
 * Windows does not hold a camera on Wi-Fi the way it does on USB (WPD), so this works there without any driver change.
 * Not verified on a camera yet.
 */
export const canTetherWifi = () => isDesktopApp() && !isMobileShell();

const GUID_KEY = 'kestrel.tether.ptpip-guid.v1';
const ADDRESS_KEY = 'kestrel.tether.wifi-address.v1';
/** What the camera shows as the computer's name when it asks to accept the connection. */
const COMPUTER_NAME = 'InFlight';

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const deviceStorage = (): Store | null => { try { return window.localStorage; } catch { return null; } };

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * This computer's PTP/IP identity, kept on the device: a camera that was paired with it once (it asked to accept
 * "InFlight") recognises it next time. Never sent anywhere but to the camera.
 */
export function ptpIpIdentity(storage: Store | null = deviceStorage(), make = newPtpIpGuid): Uint8Array {
  try {
    const saved = storage?.getItem(GUID_KEY);
    if (saved && /^[0-9a-f]{32}$/.test(saved)) return Uint8Array.from(saved.match(/../g)!.map((pair) => parseInt(pair, 16)));
  } catch { /* storage blocked: a new identity this time */ }
  const guid = make();
  try { storage?.setItem(GUID_KEY, hex(guid)); } catch { /* kept for this shoot only */ }
  return guid;
}

/** The camera address last used on this device (cameras that make their own network usually use the same one). */
export function lastCameraAddress(storage: Store | null = deviceStorage()): string {
  try { return storage?.getItem(ADDRESS_KEY) ?? ''; } catch { return ''; }
}

function rememberAddress(address: string, storage: Store | null = deviceStorage()) {
  try { storage?.setItem(ADDRESS_KEY, address); } catch { /* not kept */ }
}

/** A camera address as a person types it: digits and dots (IPv4) or an IPv6 address; anything else is refused here. */
export function cleanCameraAddress(text: string): string | null {
  const address = text.trim();
  if (/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(address)) return address.split('.').every((part) => Number(part) <= 255) ? address : null;
  if (/^[0-9a-f:]+$/i.test(address) && address.includes(':')) return address;
  return null;
}

/**
 * Connect to the camera at `address` over Wi-Fi and start tethering into `folder` (asked for when not given). Null
 * when the person cancels the folder. Throws with a readable reason when the camera cannot be reached or refuses.
 */
export async function startWifiTether(address: string, onStatus: (status: TetherStatus) => void, knownFolder?: string): Promise<UsbTether | null> {
  if (!canTetherWifi()) return null;
  const host = cleanCameraAddress(address);
  if (!host) throw new Error('Type the camera\'s address as numbers, such as 192.168.1.1.');
  let folder: string | null = knownFolder ?? null;
  if (!folder) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const chosen = await open({ directory: true, multiple: false, recursive: true, title: 'Choose the folder tethered photos are saved in' });
    folder = typeof chosen === 'string' ? chosen : null;
  }
  if (!folder) return null;
  const shootFolder = folder;
  const { invoke } = await import('@tauri-apps/api/core');
  const links: number[] = [];
  const openStream = async (): Promise<ByteStream> => {
    let link: number;
    try { link = await invoke<number>('ptp_ip_connect', { host }); }
    catch (error) { throw new Error(typeof error === 'string' ? error : 'The camera did not answer on Wi-Fi.'); }
    links.push(link);
    return {
      write: async (bytes) => { await invoke('ptp_ip_write', bytes, { headers: { 'x-link': String(link) } }); },
      read: async (max, timeoutMs) => new Uint8Array(await invoke<ArrayBuffer>('ptp_ip_read', { link, max, timeoutMs })),
      close: async () => { await invoke('ptp_ip_close', { link }).catch(() => undefined); },
    };
  };
  const closeAll = () => Promise.all(links.map((link) => invoke('ptp_ip_close', { link }).catch(() => undefined)));
  const transport = await ptpIpTransport(openStream, { guid: ptpIpIdentity(), name: COMPUTER_NAME });
  rememberAddress(host);

  const controller = new AbortController();
  let controls: CameraControls | null = null;
  const ended = runTether(transport, {
    async save(name, bytes) {
      await invoke('tether_save_frame', bytes, { headers: { 'x-folder': encodeURIComponent(shootFolder), 'x-name': encodeURIComponent(name) } });
    },
  }, {
    signal: controller.signal,
    wanted: (name) => PHOTO_EXTENSION_SET.has(name.split('.').at(-1)?.toLowerCase() ?? ''),
    onStatus,
    onConnected: (info) => { controls = cameraControls(transport, info); },
  }).then(
    () => undefined,
    async (error: unknown) => {
      await closeAll();
      return controller.signal.aborted ? undefined : (error instanceof Error ? error.message : typeof error === 'string' ? error : 'The camera stopped answering on Wi-Fi.');
    },
  );
  return { folder: shootFolder, camera: transport.camera || 'Camera', ended, stop: () => controller.abort(), controls: () => (controller.signal.aborted ? null : controls) };
}
