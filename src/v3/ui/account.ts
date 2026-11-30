/**
 * V3's optional account, as rules: who is signed in (V2's launch profile, written by the shared sign-in), whether the
 * one-line "No account needed" hint is still wanted, and whether the Pro screens may show at all.
 *
 * Accounts stay optional: nothing in Add, Choose, Edit, Share or Jobs reads anything here.
 * Pro ("Choose a plan", "Cloud credit", "Check and pay") is kept from V2 but switched off: it shows only when the existing
 * Pro feature flag (`cloudAssist`, a paid feature whose compiled default is off for every plan) is turned on by a verified
 * admin flag. V3 loads no admin flags, so in V3 it is always off until the owner decides ("Pro TBC").
 */
import { evaluateFeature } from '../../core/features';
import type { Capabilities } from '../../core/commercialAccess';
import type { FlagSet } from '../../core/featureFlags';
import type { LaunchProfile } from '../../core/launchWelcome';

export const ACCOUNT_HINT_KEY = 'inflight-v3-account-hint-dismissed';
/** The existing Pro flag the V3 Pro screens sit behind. */
export const PRO_FEATURE = 'cloudAssist' as const;

/** A signed-out, unpaid device: V3 never assumes Pro. */
const BASIC: Capabilities = {
  localEditing: true, fullEditor: false, localProjectAccess: true, localBackups: true, localDataExport: true,
  cloudUploads: false, cloudDownloads: false, cloudAi: false, cloudQuotaBytes: null, cloudReadOnlyUntilMs: null, requiresLicenceVerification: false,
};

/** True only when a verified flag set turns Pro on. With no flags (V3 today) it is off. */
export function proScreensOn(flags?: FlagSet, nowMs: number = Date.now()): boolean {
  return evaluateFeature(PRO_FEATURE, BASIC, { flags, nowMs, audience: { plan: 'basic' } }).on;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };

/** The one dismissible line shows on first run only: signed out and not dismissed. */
export function accountHintWanted(profile: LaunchProfile | null, store: Store | null = local()): boolean {
  if (profile) return false;
  try { return store?.getItem(ACCOUNT_HINT_KEY) !== '1'; } catch { return true; }
}

export function dismissAccountHint(store: Store | null = local()): void {
  try { store?.setItem(ACCOUNT_HINT_KEY, '1'); } catch { /* private window: it comes back next visit */ }
}

/** The name to greet with, or null (never an email's domain, never code). */
export function greetingName(profile: LaunchProfile | null): string | null {
  const name = profile?.displayName?.trim();
  return name ? name.slice(0, 60) : null;
}
