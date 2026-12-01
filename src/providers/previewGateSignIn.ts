/**
 * Single sign-on for the private preview (owner, 1 Dec 2026: "It may be gated by my Google log in, but doesn't actually
 * log me in from that"). The preview's gate (services/v2proto/server.mjs) verifies a Google sign-in before any of the app
 * loads. It keeps that Google credential for five minutes and hands it, once, to the app on this same site
 * (POST /V2Proto/session/google-credential, which needs the gate's HttpOnly cookie). The app signs in to its own account
 * with it, through the same steps as "Sign in with Google", so the owner signs in once for V2 (/V2Proto/) and V3
 * (/V2Proto/v3).
 *
 * Never silently a different account: if the app is already signed in as someone else, nothing changes; if the account
 * Firebase returns is not the gate's, it is signed out again. When the credential cannot be used (already taken, expired,
 * or Firebase does not accept the gate's OAuth client), sign-in offers "Continue as <email>", which opens Google's own
 * pop-up on that account. Nothing here runs outside /V2Proto, in the desktop or phone apps, or on the public site.
 * The credential is never stored, logged or put in a URL.
 */
import type { Session } from '../core/cloudInterfaces';
import type { ProviderResult, SignInDeps } from './accountSignIn';

export const PREVIEW_ROOT = '/V2Proto';
export const PREVIEW_HAND_OFF = `${PREVIEW_ROOT}/session/google-credential`;
export const PREVIEW_SIGN_OUT = `${PREVIEW_ROOT}/signout`;

/** True on the preview's pages only (/V2Proto, /V2Proto/…), in a browser, never in the installed apps. */
export function underPreviewGate(pathname: string, desktopApp: boolean): boolean {
  return !desktopApp && (pathname === PREVIEW_ROOT || pathname.startsWith(`${PREVIEW_ROOT}/`));
}

export type GateIdentity = { email: string; credential: string | null };

/** The gate's answer, checked: an email, and a JWT-shaped credential or null. Anything else is ignored. */
export function parseGateIdentity(body: unknown): GateIdentity | null {
  if (!body || typeof body !== 'object') return null;
  const { email: raw, credential } = body as Record<string, unknown>;
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || email.length > 320) return null;
  const token = typeof credential === 'string' && credential.length <= 10_000 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(credential) ? credential : null;
  return { email, credential: token };
}

/** Ask the gate once. Same-origin POST with the gate's cookie; the token comes back in the body, never a URL. */
export async function takeGateIdentity(fetchImpl: typeof fetch = fetch): Promise<GateIdentity | null> {
  try {
    const response = await fetchImpl(PREVIEW_HAND_OFF, { method: 'POST', credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return null;
    return parseGateIdentity(await response.json());
  } catch {
    return null;
  }
}

export type GateSignIn =
  /** Not the preview, or this build has no sign-in. */
  | { kind: 'not-here' }
  /** Already signed in to the app as the gate's account. */
  | { kind: 'already'; email: string }
  /** Signed in to the app as another account: left exactly as it was. */
  | { kind: 'other-account'; email: string }
  | { kind: 'signed-in'; email: string; result: ProviderResult }
  /** Could not sign in with the gate's credential: sign-in offers "Continue as <email>". */
  | { kind: 'offer'; email: string };

export type GateDeps = {
  underGate(): boolean;
  configured(): boolean;
  current(): Promise<Session | null>;
  take(): Promise<GateIdentity | null>;
  /** Google sign-in (keep, profile, Pro) whose first step is signing in with this ID token. */
  signInWithIdToken(idToken: string): Promise<ProviderResult>;
  signOut(): Promise<void>;
};

const sameEmail = (a: string | undefined, b: string) => (a ?? '').trim().toLowerCase() === b;

export async function signInFromPreviewGate(deps: GateDeps): Promise<GateSignIn> {
  if (!deps.underGate() || !deps.configured()) return { kind: 'not-here' };
  const identity = await deps.take();
  if (!identity) return { kind: 'not-here' };
  const { email, credential } = identity;
  const current = await deps.current().catch(() => null);
  if (current) return sameEmail(current.email, email) ? { kind: 'already', email } : { kind: 'other-account', email };
  if (!credential) return { kind: 'offer', email };
  try {
    const result = await deps.signInWithIdToken(credential);
    const session = result.kind === 'signed-in' || result.kind === 'verify-email' ? result.session : null;
    if (!session) return { kind: 'offer', email };
    if (!sameEmail(session.email, email)) {
      await deps.signOut().catch(() => undefined);
      return { kind: 'offer', email };
    }
    return { kind: 'signed-in', email, result };
  } catch {
    return { kind: 'offer', email };
  }
}

async function realDeps(): Promise<GateDeps> {
  const [{ firebaseAuth, isSignInConfigured }, { signInWithGoogleUsing, signOutEverywhere }, { isDesktopApp }] = await Promise.all([
    import('./firebaseAuth'), import('./accountSignIn'), import('./desktopShell'),
  ]);
  return {
    underGate: () => typeof location !== 'undefined' && underPreviewGate(location.pathname, isDesktopApp()),
    configured: isSignInConfigured,
    current: () => firebaseAuth.current(),
    take: () => takeGateIdentity(),
    signInWithIdToken: (idToken) => signInWithGoogleUsing(() => firebaseAuth.signInWithGoogleIdToken(idToken), true),
    signOut: () => signOutEverywhere(),
  };
}

let started: Promise<GateSignIn> | null = null;
/** Once per page: V2 and V3 both call this at start; sign-in panels read the same answer for "Continue as". */
export function startPreviewGateSignIn(deps?: Partial<GateDeps>): Promise<GateSignIn> {
  started ??= realDeps().then((real) => signInFromPreviewGate({ ...real, ...deps })).catch(() => ({ kind: 'not-here' as const }));
  return started;
}

/** "Continue as <email>": Google's own pop-up, on the gate's account. The person can still choose another there. */
export async function continueAsPreviewAccount(email: string, keep: boolean, deps: Partial<SignInDeps> = {}): Promise<ProviderResult> {
  const [{ firebaseAuth }, { signInWithGoogleUsing }] = await Promise.all([import('./firebaseAuth'), import('./accountSignIn')]);
  return signInWithGoogleUsing(() => firebaseAuth.signInWithGoogleAs(email), keep, deps);
}

/** Sign out of the app here, then of the preview's gate (which clears its cookie and shows its sign-in page). */
export async function signOutOfPreview(go: (url: string) => void = (url) => location.assign(url)): Promise<void> {
  try {
    const { signOutEverywhere } = await import('./accountSignIn');
    await signOutEverywhere();
  } catch { /* the gate's sign-out still goes ahead */ }
  go(PREVIEW_SIGN_OUT);
}

/** For the sign-out buttons: offer "sign out of the preview too" only on the preview's pages. */
export function onPreviewPages(): boolean {
  if (typeof location === 'undefined' || typeof window === 'undefined') return false;
  return underPreviewGate(location.pathname, '__TAURI_INTERNALS__' in window);
}
