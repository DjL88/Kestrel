/**
 * V3 Settings › Account once signed in, as rules (the screen is `AccountDetails.tsx`). Pure, so every state is tested
 * without Firebase, a network or a licence store.
 *
 * - The email line says in words whether the address is verified; unknown stays unknown (no line, never a guess).
 * - The plan comes from this device's licence store, as V2's Account settings read it, so it is right offline and
 *   signed out it is never shown. Pro only when the store's verified access says so.
 * - "Download my data" and "Delete my account" (V2's AccountDataPanel) need the online account service: offline they
 *   wait and say so; in a build with no account service they say they are not in this version yet, never fail silently.
 */
import type { LicencePlan } from '../../core/licencePlan';
import type { Session } from '../../core/cloudInterfaces';

export type EmailCheck = 'verified' | 'unverified' | 'unknown';

/** Whether the signed-in email is verified, from the session's own word; 'unknown' when it gives none or there is no email. */
export function emailCheck(session: Pick<Session, 'email' | 'emailVerified'> | null): EmailCheck {
  if (!session?.email) return 'unknown';
  if (session.emailVerified === true) return 'verified';
  if (session.emailVerified === false) return 'unverified';
  return 'unknown';
}

export type PlanName = 'checking' | 'basic' | 'pro';

/** Basic unless the device's verified licence says Pro. */
export function planName(plan: LicencePlan): PlanName {
  if (plan.kind === 'checking') return 'checking';
  return plan.kind === 'pro-account' || plan.kind === 'pro-key' ? 'pro' : 'basic';
}

/** The date an account's Pro stops working offline, when there is one to show (bought outright has none). */
export function planOfflineUntil(plan: LicencePlan): number | null {
  return plan.kind === 'pro-account' && !plan.owned ? plan.offlineUntilMs : null;
}

export type DataPanelState = 'ready' | 'offline' | 'unavailable';

/** Whether V2's "Download my data / Delete my account" panel can be offered here and now. */
export function dataPanelState(online: boolean, serviceConfigured: boolean): DataPanelState {
  if (!serviceConfigured) return 'unavailable';
  return online ? 'ready' : 'offline';
}
