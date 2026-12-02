/**
 * Sign in with OpenRouter instead of pasting a key (owner, 2 Dec 2026: "or they log into their service"). OpenRouter's
 * own sign-in page in the system browser (desktop app) or a pop-up (web); the person signs in and agrees there, and
 * OpenRouter makes a key for InFlight, labelled "InFlight" in their account. The password never passes through InFlight.
 * The key is returned to Settings, which keeps it like a pasted one (the keychain, one name per provider).
 *
 * Not offered in the phone and tablet apps, which have no sign-in listener yet.
 */
import { challengeFor, makeVerifier } from '../core/cloudDrive';
import { OPENROUTER_KEYS_URL, openRouterExchange, openRouterKeyFrom, openRouterSignInPage } from '../core/byoAi';
import { isMobileShell } from './desktopShell';
import { catchSignInRedirect, signInFetch, SignInBlocked } from './oauthSession';

export type OpenRouterSignInFailure = 'blocked' | 'cancelled' | 'offline' | 'failed';
export class OpenRouterSignInError extends Error {
  constructor(readonly reason: OpenRouterSignInFailure) { super(reason); this.name = 'OpenRouterSignInError'; }
}

export const openRouterSignInOffered = (): boolean => !isMobileShell();

export interface SignInDeps {
  /** Opens the page and returns the code (tests pass a stand-in). */
  redirect?: typeof catchSignInRedirect;
  fetch?: typeof fetch;
}

/** Sign in, and return the key OpenRouter made for InFlight. Must be called from a click. */
export async function signInToOpenRouter(deps: SignInDeps = {}): Promise<string> {
  const verifier = makeVerifier(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = await challengeFor(verifier);
  let code: string;
  try {
    ({ code } = await (deps.redirect ?? catchSignInRedirect)((callbackUrl, state) => openRouterSignInPage({ callbackUrl, challenge, state })));
  } catch (error) {
    throw new OpenRouterSignInError(error instanceof SignInBlocked ? 'blocked' : 'cancelled');
  }
  let response: Response;
  try {
    const fetcher = deps.fetch ?? await signInFetch();
    response = await fetcher(OPENROUTER_KEYS_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(openRouterExchange(code, verifier)),
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new OpenRouterSignInError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'failed');
  }
  const key = response.ok ? openRouterKeyFrom(await response.json().catch(() => null)) : null;
  if (!key) throw new OpenRouterSignInError('failed');
  return key;
}
