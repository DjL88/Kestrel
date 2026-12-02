import { authorizeUrl, challengeFor, CLOUD_DRIVES, exchangeBody, explainSignInError, isConfigured, makeVerifier, parseCallbackQuery, parseTokens, refreshBody, type CloudDriveConfig, type CloudDriveKind, type Tokens } from '../core/cloudDrive';
import { isDesktopApp, isMobileShell } from './desktopShell';
import { createOAuthTokenStore } from './oauthTokenStore';

/**
 * Signing in to Dropbox, Google Drive or OneDrive from the web build: a small pop-up, the provider's own sign-in page, and a
 * one-time code that InFlight swaps for a token itself. The password never passes through InFlight. Tokens stay on this device.
 */
// The page sits under the build's base path (the V2 preview is served from /V2Proto/), so the redirect must too.
const REDIRECT = () => `${location.origin}${(import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/')}oauth-callback.html`;
const env = import.meta.env as Record<string, string | undefined>;

export const clientIdFor = (kind: CloudDriveKind) => env[CLOUD_DRIVES[kind].clientIdEnv];
const secretFor = (kind: CloudDriveKind) => { const name = CLOUD_DRIVES[kind].clientSecretEnv; return name ? env[name] : undefined; };

/** Offered only when this build has been registered with the provider and can open a sign-in window. */
export const cloudDriveAvailable = (kind: CloudDriveKind) => cloudDriveUnavailableReason(kind) === null;

export function cloudDriveUnavailableReason(kind: CloudDriveKind): string | null {
  if (!isConfigured(clientIdFor(kind))) return `This copy of InFlight is not yet registered with ${CLOUD_DRIVES[kind].name}. Use the ${CLOUD_DRIVES[kind].name} folder on your computer for now.`;
  if (isMobileShell()) return `Signing in to ${CLOUD_DRIVES[kind].name} from the phone app is coming. Use its folder on your device, or sign in from the web version.`;
  // InFlight's Google client is a "Desktop app" client: Google refuses its sign-in from a web page (no https redirect can
  // be registered for it, and a web client would need a secret a browser cannot keep). Say so rather than fail in a pop-up.
  if (kind === 'googledrive' && !isDesktopApp()) return 'Sign in to Google Drive from the InFlight desktop app for now, or use the Google Drive folder on your computer.';
  return null;
}

/** The desktop app's own HTTP client has no cross-origin limits; the browser's fetch is used on the web. */
async function httpFetch(): Promise<typeof fetch> {
  if (isDesktopApp()) {
    // Sent without an Origin (an empty one makes the plugin drop it): Microsoft refuses a desktop token request that
    // carries the web view's Origin, with invalid_request (AADSTS90023).
    const native = (await import('@tauri-apps/plugin-http')).fetch as typeof fetch;
    return (input, init) => { const headers = new Headers(init?.headers); headers.set('Origin', ''); return native(input, { ...init, headers }); };
  }
  return (input, init) => fetch(input, init);
}

type Answer = { code: string | null; state: string | null; error: string | null };

function waitForAnswer(popup: Window | null, state: string, timeoutMs = 180_000): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kestrel-oauth') : null;
    const finish = (fn: () => void) => { window.removeEventListener('message', onMessage); channel?.close(); clearInterval(poll); clearTimeout(timer); fn(); };
    const accept = (data: unknown) => { const m = data as { kestrelOAuth?: boolean } & Answer; if (m?.kestrelOAuth && m.state === state) finish(() => resolve(m)); };
    const onMessage = (event: MessageEvent) => { if (event.origin === location.origin) accept(event.data); };
    window.addEventListener('message', onMessage);
    if (channel) channel.onmessage = (event) => accept(event.data);
    const poll = setInterval(() => { if (popup?.closed) finish(() => reject(new Error(explainSignInError('access_denied')))); }, 700);
    const timer = setTimeout(() => finish(() => reject(new Error(explainSignInError(null)))), timeoutMs);
  });
}

async function tokenRequest(config: CloudDriveConfig, body: URLSearchParams, now: number, previousRefresh?: string): Promise<Tokens> {
  let response: Response;
  try { response = await (await httpFetch())(config.tokenUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }); }
  catch { throw new Error(`Could not reach ${config.name}. Check your connection.`); }
  const json = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(explainSignInError(json?.error));
  return parseTokens(json, now, previousRefresh);
}

/** Open the provider's sign-in, and return tokens once the person has agreed. Must be called from a click. */
export async function signInToCloudDrive(kind: CloudDriveKind, now = Date.now()): Promise<Tokens> {
  const reason = cloudDriveUnavailableReason(kind);
  if (reason) throw new Error(reason);
  return signInWith(CLOUD_DRIVES[kind], clientIdFor(kind)!, secretFor(kind), now);
}

/**
 * The same sign-in for another registration of a provider (V3's read-only photo sources, cloudPhotoSource.ts): the
 * desktop app's loopback listener or the web pop-up, PKCE, and the code swapped for tokens here. Must be called from a click.
 */
export async function signInWith(config: CloudDriveConfig, clientId: string, clientSecret: string | undefined, now = Date.now()): Promise<Tokens> {
  const verifier = makeVerifier(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await challengeFor(verifier);
  const { code, redirectUri } = await catchSignInRedirect((redirect, state) => authorizeUrl(config, { clientId, redirectUri: redirect, state, challenge }));
  return tokenRequest(config, exchangeBody(config, { clientId, clientSecret, code, verifier, redirectUri }), now);
}

/** The pop-up was blocked by the browser (said so, so the person can allow it). */
export class SignInBlocked extends Error {
  constructor() { super('Your browser blocked the sign-in window. Allow pop-ups for this page and try again.'); this.name = 'SignInBlocked'; }
}

/**
 * Open a provider's sign-in page and catch the one-time code it sends back: the desktop app's system browser and a
 * one-shot listener on this computer, or a pop-up and `oauth-callback.html` on the web. `pageFor` builds the sign-in
 * address from the redirect address and a fresh `state`, which must come back unchanged. Must be called from a click.
 */
export async function catchSignInRedirect(pageFor: (redirectUri: string, state: string) => string): Promise<{ code: string; redirectUri: string }> {
  const state = makeVerifier(crypto.getRandomValues(new Uint8Array(32)));
  let redirectUri: string;
  let answer: Answer;
  if (isDesktopApp()) {
    // Desktop: the system browser (where the person is probably already signed in) and a one-shot listener on this computer.
    const { invoke } = await import('@tauri-apps/api/core');
    try { redirectUri = await invoke<string>('oauth_listen_start'); } catch (error) { throw new Error(typeof error === 'string' ? error : explainSignInError(null)); }
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(pageFor(redirectUri, state));
      const query = await invoke<string>('oauth_listen_wait', { timeoutSecs: 180 });
      answer = { ...parseCallbackQuery(query, state), state };
    } catch (error) {
      await invoke('oauth_listen_stop').catch(() => undefined);
      throw new Error(typeof error === 'string' ? error : explainSignInError(null));
    }
  } else {
    redirectUri = REDIRECT();
    const popup = window.open(pageFor(redirectUri, state), 'kestrel-oauth', 'popup,width=520,height=720');
    if (!popup) throw new SignInBlocked();
    answer = await waitForAnswer(popup, state);
  }
  if (answer.error || !answer.code) throw new Error(explainSignInError(answer.error));
  return { code: answer.code, redirectUri };
}

/** POST with the desktop app's own client (no Origin) or the browser's fetch: for a sign-in's code exchange. */
export async function signInFetch(): Promise<typeof fetch> { return httpFetch(); }

const tokenStore = createOAuthTokenStore({
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
});

export function saveTokens(connectionId: string, tokens: Tokens): void { tokenStore.remember(connectionId, tokens); }
export function rememberTokens(connectionId: string, tokens: Tokens): void { tokenStore.remember(connectionId, tokens); }
export function forgetTokens(connectionId: string): void { tokenStore.forget(connectionId); }
export function hasTokens(connectionId: string): boolean { return tokenStore.has(connectionId); }

/** A current access token for one connection, refreshed quietly when it is about to expire. */
export async function accessTokenFor(connectionId: string, kind: CloudDriveKind, now = Date.now()): Promise<string> {
  return accessTokenWith(connectionId, CLOUD_DRIVES[kind], clientIdFor(kind) ?? '', secretFor(kind), now);
}

/** As accessTokenFor, for another registration of a provider (signInWith). */
export async function accessTokenWith(connectionId: string, config: CloudDriveConfig, clientId: string, clientSecret: string | undefined, now = Date.now()): Promise<string> {
  try {
    return await tokenStore.access(connectionId, now, tokens =>
      tokenRequest(config, refreshBody({ clientId, clientSecret, refreshToken: tokens.refreshToken! }), now, tokens.refreshToken));
  } catch (error) {
    // A network failure keeps the sign-in; only a refused refresh asks the person to sign in again.
    if (error instanceof Error && /Could not reach/.test(error.message)) throw error;
    throw new Error(`Sign in to ${config.name} again.`);
  }
}

/** The build setting a provider registration's client id is read from (VITE_… values are public by design). */
export const buildSetting = (name: string) => env?.[name];
