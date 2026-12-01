/**
 * Cloud runs on the account (owner, 1 Dec 2026), as pure rules (usage.test.ts): what the two bars in Settings › Account
 * show. "Pro this month" is the same 1,000 runs on the monthly and the annual plan; only the rollover differs (monthly up
 * to 200 runs for 7 days, annual up to 500 for 30), and the control plane says how many and until when: nothing here
 * assumes either. The "Top-up wallet" holds runs bought at 2,000 per £5 that never expire. Runs are used in this order:
 * this month's, then rollover, then the wallet; the server keeps that order, the app only says it.
 *
 * Shape agreed with the Cloud Run session: GET /v1/me/usage (signed in; 401 when not). Free returns its taster as
 * month.included (0 today) with no rollover. 503 CREDITS_NOT_CONFIGURED (billing off) is treated like offline: no bars.
 */

export interface AccountUsage {
  plan: 'free' | 'pro';
  billing: 'monthly' | 'annual' | null;
  month: { used: number; included: number; resetsOn: string };
  rollover: { runs: number; fromMonth: string; expiresOn: string } | null;
  wallet: { runs: number };
  topUp: { price: { amount: number; currency: string }; runs: number } | null;
  asOf: string;
}

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);
const day = (value: unknown): string | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value : null);

/** A server answer read back; anything missing or odd means no bars (never a guessed number). */
export function sanitiseUsage(raw: unknown): AccountUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const plan = v.plan === 'pro' ? 'pro' : v.plan === 'free' ? 'free' : null;
  if (!plan) return null;
  const month = (v.month ?? {}) as Record<string, unknown>;
  const used = count(month.used); const included = count(month.included); const resetsOn = day(month.resetsOn);
  const wallet = count(((v.wallet ?? {}) as Record<string, unknown>).runs);
  if (plan === 'pro' && (used === null || included === null || included === 0 || resetsOn === null)) return null;
  const r = v.rollover as Record<string, unknown> | null | undefined;
  const rRuns = r ? count(r.runs) : null;
  const rollover = r && rRuns && rRuns > 0 && day(r.expiresOn) && typeof r.fromMonth === 'string' && /^\d{4}-\d{2}$/.test(r.fromMonth)
    ? { runs: rRuns, fromMonth: r.fromMonth, expiresOn: day(r.expiresOn)! } : null;
  const t = v.topUp as Record<string, unknown> | null | undefined;
  const price = t ? (t.price as Record<string, unknown> | undefined) : undefined;
  const topUp = t && price && count(t.runs) && typeof price.amount === 'number' && typeof price.currency === 'string'
    ? { price: { amount: price.amount, currency: price.currency }, runs: count(t.runs)! } : null;
  return {
    plan,
    billing: v.billing === 'annual' ? 'annual' : v.billing === 'monthly' ? 'monthly' : null,
    month: { used: used ?? 0, included: included ?? 0, resetsOn: resetsOn ?? '' },
    rollover,
    wallet: { runs: wallet ?? 0 },
    topUp,
    asOf: typeof v.asOf === 'string' ? v.asOf : '',
  };
}

/** The month bar's parts as shares of its length (this month's runs, then the rollover after them). */
export interface MonthBar {
  usedShare: number;
  rolloverShare: number;
  /** Runs left this month, rollover included. */
  left: number;
  /** Month and rollover both used up. */
  monthEmpty: boolean;
  /** Everything used up, the wallet too: cloud waits for the reset or a top-up. */
  paused: boolean;
}

export function monthBar(usage: AccountUsage): MonthBar {
  const rollover = usage.rollover?.runs ?? 0;
  const total = usage.month.included + rollover;
  const used = Math.min(usage.month.used, total);
  const left = Math.max(0, total - used);
  return {
    usedShare: total > 0 ? used / total : 0,
    rolloverShare: total > 0 ? rollover / total : 0,
    left,
    monthEmpty: left === 0,
    paused: left === 0 && usage.wallet.runs === 0,
  };
}

/** The wallet bar's fill: against one top-up, or the wallet itself when it holds more. */
export function walletShare(usage: AccountUsage): number {
  const scale = Math.max(usage.wallet.runs, usage.topUp?.runs ?? 0, 1);
  return usage.wallet.runs / scale;
}
