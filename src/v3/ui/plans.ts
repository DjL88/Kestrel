/**
 * Basic and Pro in V3 (owner, 1 Dec 2026; the model is in src/core/credits.ts). Behind one switch that is OFF by default:
 * a build turns it on with VITE_V3_PLANS=on, and a single device can preview it with the `inflight-v3-plans-preview`
 * key (tests use that). While it is off, nothing here changes anything: no watermark lock, no credit lines, no calls.
 *
 * The plan comes from the account: the control plane's `/v1/me/credits` (Paddle subscription → licence → plan), or this
 * device's signed Pro grant. Offline, the last answer for the signed-in account is used (up to 30 days), so the
 * screens stay calm and say when credits were last checked. Signed out, or with nothing known, the device is Basic:
 * everything local still works and exports carry the InFlight kite. The lock is the app's own and is a deterrent, not
 * tamper-proof; the control plane still meters every credit itself.
 */
import { useSyncExternalStore } from 'react';
import { creditsFromServer, estimateJob, markLockedFor, megapixelsOf, type CreditItem, type CreditPlan, type CreditsAnswer, type JobCredits } from '../../core/credits';
import type { ProcessingFile } from '../../core/processingTarget';

export const PLANS_PREVIEW_KEY = 'inflight-v3-plans-preview';
export const CREDITS_CACHE_KEY = 'inflight-v3-credits';
/** How long a last-known answer is used while offline. */
export const CACHE_DAYS = 30;
const DAY_MS = 86_400_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const local = (): Store | null => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
const buildSwitch = (): string | undefined => { try { return import.meta.env?.VITE_V3_PLANS; } catch { return undefined; } };

/** The plans switch: off unless this build or this device turns it on. */
export function plansOn(build: string | undefined = buildSwitch(), store: Store | null = local()): boolean {
  if (build === 'on') return true;
  try { return store?.getItem(PLANS_PREVIEW_KEY) === '1'; } catch { return false; }
}

export interface KnownCredits { answer: CreditsAnswer; checkedAtMs: number }

/** The last answer kept on this device, or null when none, unreadable or older than CACHE_DAYS. */
export function readCachedCredits(nowMs: number, store: Store | null = local()): KnownCredits | null {
  try {
    const raw = store?.getItem(CREDITS_CACHE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { body?: unknown; checkedAtMs?: unknown };
    const at = typeof v.checkedAtMs === 'number' && Number.isFinite(v.checkedAtMs) ? v.checkedAtMs : 0;
    if (at <= 0 || at > nowMs + DAY_MS || nowMs - at > CACHE_DAYS * DAY_MS) return null;
    const answer = creditsFromServer(v.body);
    return answer ? { answer, checkedAtMs: at } : null;
  } catch { return null; }
}

export function writeCachedCredits(body: unknown, checkedAtMs: number, store: Store | null = local()): void {
  try { store?.setItem(CREDITS_CACHE_KEY, JSON.stringify({ body, checkedAtMs })); } catch { /* private window: asked again next time */ }
}

export function forgetCachedCredits(store: Store | null = local()): void {
  try { store?.removeItem(CREDITS_CACHE_KEY); } catch { /* nothing to forget */ }
}

export interface PlanState {
  on: boolean;
  signedIn: boolean;
  online: boolean;
  plan: CreditPlan;
  /** Basic: the watermark is the kite and cannot be removed or replaced. Never true while the switch is off. */
  markLocked: boolean;
  /** What the account said, now or last time; null when signed out or never checked. */
  known: KnownCredits | null;
  /** True when `known` came from the server during this session (not the kept copy). */
  fresh: boolean;
}

/** The plan to act on: a paid grant on this device counts as Pro; otherwise the account's answer; otherwise Basic. */
export function planFrom(signedIn: boolean, paidHere: boolean, known: KnownCredits | null): CreditPlan {
  if (paidHere) return known?.answer.plan === 'plus' ? 'plus' : 'pro';
  if (!signedIn || !known) return 'basic';
  return known.answer.plan;
}

export function planState(on: boolean, signedIn: boolean, online: boolean, paidHere: boolean, known: KnownCredits | null, fresh: boolean): PlanState {
  const k = signedIn ? known : null;
  const plan = planFrom(signedIn, paidHere, k);
  return { on, signedIn, online, plan, markLocked: on && markLockedFor(plan), known: k, fresh: fresh && !!k };
}

const OFF: PlanState = { on: false, signedIn: false, online: true, plan: 'basic', markLocked: false, known: null, fresh: false };
let current: PlanState = OFF;
const listeners = new Set<() => void>();
export function setPlanState(next: PlanState): void {
  current = next;
  listeners.forEach((listener) => listener());
}
/** Every screen reads the one plan state; App keeps it up to date (usePlanSync). */
export function usePlanState(): PlanState {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => current, () => current);
}

/**
 * What a cloud save of these files will use in credits: a 16-bit TIFF at the TIFF rate, otherwise a full-size save by
 * size (an unknown size is charged as the larger one, so the estimate never comes out low). Null without a wallet.
 */
export function saveJobCredits(files: readonly ProcessingFile[], format: 'jpeg' | 'tiff16', known: KnownCredits | null): JobCredits | null {
  if (!known) return null;
  const items: CreditItem[] = files.map((file) => (format === 'tiff16' ? { stage: 'tiff16' } : { stage: 'save', megapixels: megapixelsOf(file.pixels) }));
  return estimateJob(items, known.answer.wallet, known.answer.rules);
}
