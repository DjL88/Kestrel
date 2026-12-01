/**
 * Google Drive in V3 Add: the person picks photos in Google's own Picker, and InFlight reads only those (drive.file).
 *
 * The Picker never runs inside InFlight's own page: Google's script would have to be loaded into the app (the desktop
 * app's security policy allows only its own scripts, and the website sends no referrer, which a locked Picker key needs).
 * Instead InFlight opens its small hosted page, `drive-picker.html` (public/), which signs in with Google's Web client,
 * shows the Picker and hands back only what was picked:
 * - on the web, in a pop-up, through a same-origin BroadcastChannel (with a token for reading, about an hour, no refresh);
 * - in the desktop app, in the system browser, by sending the browser to this computer's one-shot loopback listener with
 *   `ids=` (file ids only, never a token). The desktop app reads the picked files with its own sign-in (Desktop client,
 *   refreshed quietly), which Google accepts because the Picker grants the files to the whole project (setAppId).
 * Phones: not yet (as Dropbox and OneDrive); their Files app lists Google Drive.
 */
import { GOOGLE_DRIVE_WEB_CLIENT_ENV, GOOGLE_PICKER_KEY_ENV, GOOGLE_PROJECT_NUMBER_ENV, parsePickedDocs, parsePickedIds, PHOTO_SOURCES } from '../core/cloudPhotoSource';
import { isConfigured, makeVerifier } from '../core/cloudDrive';
import { isDesktopApp } from './desktopShell';
import { buildSetting } from './oauthSession';

export const DESKTOP_CLIENT_ENV = PHOTO_SOURCES.googledrive.clientIdEnv;
export const DESKTOP_SECRET_ENV = PHOTO_SOURCES.googledrive.clientSecretEnv ?? 'VITE_GOOGLE_DRIVE_CLIENT_SECRET';
const SITE_ENV = 'VITE_KESTREL_SITE_URL';
/** Where the hosted picker page lives, when not `<site>/drive-picker.html` (for example a preview). */
const PICKER_URL_ENV = 'VITE_GOOGLE_DRIVE_PICKER_URL';

/** The page's address: beside the web build itself, or on the public site for the desktop app. */
export function pickerPageUrl(env: { desktop: boolean; origin: string; base: string; site?: string; override?: string }): string | null {
  if (env.override && /^https:\/\//.test(env.override)) return env.override;
  if (!env.desktop) return `${env.origin}${env.base.replace(/\/?$/, '/')}drive-picker.html`;
  if (!env.site || !/^https:\/\//.test(env.site)) return null;
  return `${env.site.replace(/\/+$/, '')}/drive-picker.html`;
}

const pageUrl = () => pickerPageUrl({
  desktop: isDesktopApp(), origin: typeof location === 'undefined' ? '' : location.origin, base: import.meta.env?.BASE_URL ?? '/',
  site: buildSetting(SITE_ENV), override: buildSetting(PICKER_URL_ENV),
});

/** Public settings the hosted page needs (client id, Picker key, project number), or null when this build lacks one. */
export function pickerSettings(): { clientId: string; key: string; appId: string } | null {
  const clientId = buildSetting(GOOGLE_DRIVE_WEB_CLIENT_ENV);
  const key = buildSetting(GOOGLE_PICKER_KEY_ENV);
  const appId = buildSetting(GOOGLE_PROJECT_NUMBER_ENV);
  return isConfigured(clientId) && isConfigured(key) && isConfigured(appId) ? { clientId: clientId!, key: key!, appId: appId! } : null;
}

/** True when this build can sign in to Google Drive and run the Picker here (phones are said apart, by the caller). */
export function googleDriveConfigured(): boolean {
  if (!pickerSettings() || !pageUrl()) return false;
  return isDesktopApp() ? isConfigured(buildSetting(DESKTOP_CLIENT_ENV)) && isConfigured(buildSetting(DESKTOP_SECRET_ENV)) : true;
}

/** What the hosted page is told, in the address fragment (never sent to a server). */
export function pickerFragment(args: { mode: 'web' | 'token' | 'desktop'; state: string; settings: { clientId: string; key: string; appId: string }; back?: string }): string {
  const p = new URLSearchParams({ mode: args.mode, state: args.state, client: args.settings.clientId, key: args.settings.key, app: args.settings.appId });
  if (args.back) p.set('back', args.back);
  return `#${p.toString()}`;
}

export interface PickedPhoto { id: string; name: string; size: number; lastModified: number }
export interface WebAnswer { photos: PickedPhoto[]; token: { accessToken: string; expiresAt: number } | null }

/** Read the page's answer on the web (same origin only). Pure, tested. */
export function readWebAnswer(data: unknown, state: string, now: number): WebAnswer | 'cancelled' | null {
  const m = data as { kestrelDrivePicker?: boolean; state?: string; cancelled?: boolean; docs?: unknown; accessToken?: unknown; expiresIn?: unknown } | null;
  if (!m?.kestrelDrivePicker || m.state !== state) return null;
  if (m.cancelled) return 'cancelled';
  const seconds = typeof m.expiresIn === 'number' && m.expiresIn > 0 ? Math.min(m.expiresIn, 3600) : 3600;
  const token = typeof m.accessToken === 'string' && m.accessToken ? { accessToken: m.accessToken, expiresAt: now + seconds * 1000 } : null;
  return { photos: parsePickedDocs(m.docs).map(({ id, name, size, lastModified }) => ({ id, name, size, lastModified })), token };
}

export class PickerClosed extends Error { constructor() { super('cancelled'); } }

function webRound(mode: 'web' | 'token', timeoutMs = 300_000): Promise<WebAnswer> {
  const settings = pickerSettings();
  const url = pageUrl();
  if (!settings || !url) return Promise.reject(new Error('unregistered'));
  const state = makeVerifier(crypto.getRandomValues(new Uint8Array(32)));
  const popup = window.open(`${url}${pickerFragment({ mode, state, settings })}`, 'kestrel-drive-picker', 'popup,width=1000,height=720');
  if (!popup) return Promise.reject(new Error('blocked'));
  return new Promise((resolve, reject) => {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kestrel-drive-picker') : null;
    const finish = (fn: () => void) => { window.removeEventListener('message', onMessage); channel?.close(); clearInterval(poll); clearTimeout(timer); fn(); };
    const accept = (data: unknown) => {
      const answer = readWebAnswer(data, state, Date.now());
      if (answer === 'cancelled') finish(() => reject(new PickerClosed()));
      else if (answer) finish(() => resolve(answer));
    };
    const onMessage = (event: MessageEvent) => { if (event.origin === location.origin) accept(event.data); };
    window.addEventListener('message', onMessage);
    if (channel) channel.onmessage = (event) => accept(event.data);
    const poll = setInterval(() => { if (popup.closed) setTimeout(() => finish(() => reject(new PickerClosed())), 800); }, 700);
    const timer = setTimeout(() => finish(() => reject(new PickerClosed())), timeoutMs);
  });
}

/** Web: a token for reading only (Settings › Drives › Connect, or Sign in again). Call from a click. */
export const webGoogleToken = async () => {
  const answer = await webRound('token');
  if (!answer.token) throw new Error('Google did not hand back a sign-in.');
  return answer.token;
};

/** Web: pick photos; a fresh reading token comes back with them. Call from a click. */
export const webGooglePick = () => webRound('web');

/** Desktop: the system browser shows the Picker; only the picked ids come back, through the loopback. */
export async function desktopGooglePick(): Promise<string[]> {
  const settings = pickerSettings();
  const url = pageUrl();
  if (!settings || !url) throw new Error('unregistered');
  const { invoke } = await import('@tauri-apps/api/core');
  const back = await invoke<string>('oauth_listen_start');
  const state = makeVerifier(crypto.getRandomValues(new Uint8Array(32)));
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(`${url}${pickerFragment({ mode: 'desktop', state, settings, back })}`);
    const query = await invoke<string>('oauth_listen_wait', { timeoutSecs: 300 });
    const answer = new URLSearchParams(query);
    if (answer.get('state') !== state) throw new Error('The answer did not match this request.');
    if (answer.get('error')) throw new PickerClosed();
    return parsePickedIds(query);
  } catch (error) {
    await invoke('oauth_listen_stop').catch(() => undefined);
    throw error;
  }
}
