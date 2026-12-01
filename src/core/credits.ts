/**
 * Cloud credits for Basic and Pro (owner, 1 December 2026; cost analysis on #890). One shared contract for the app and
 * the control plane. Pure: no network, no clock, no storage. The app only DISPLAYS and ESTIMATES with it; the control
 * plane meters and charges (services/control-plane/src/creditAllowance.ts), never the app alone.
 *
 * What a credit is: one light cloud action, such as analysing one photo. £5 buys 5,000, so a credit is worth 0.1p. The
 * prepaid balance stays in money (millicredits, 1p = 1,000; cloudBalance.ts), so 1 credit = 100 millicredits. Heavier
 * work costs several credits (CREDIT_RATES): an edit preview 3, a full-size save 5 up to 24 MP and 10 up to 50 MP, a
 * 16-bit TIFF 40. Every rate and allowance is a default the owner can change in /admin (readCreditRules clamps them).
 *
 * Plans: Basic has everything local and 50 credits a month after a verified sign-in. Pro has 2,000 credits a month.
 * Top-ups add credits that never expire. Monthly credits end at the next month (UTC); for the first 7 days of a month,
 * last month's unspent credits are used first ("grace"). Spending order: grace, then this month's, then top-up.
 * Running out never blocks local work and never deletes anything: cloud work pauses until a top-up or the next month.
 */

export type CreditPlan = 'basic' | 'pro' | 'plus';

/** What a piece of cloud work is, for its price in credits. */
export type CreditStage = 'analyse' | 'preview' | 'save' | 'tiff16';

/** Ledger millicredits (1p = 1,000) in one credit (0.1p). */
export const MILLICREDITS_PER_CREDIT = 100;

export interface CreditRules {
  /** Credits included each month. Pro Plus is not part of the 1 December model: it has Pro's until the owner decides. */
  monthly: Record<CreditPlan, number>;
  /** Days at the start of a month in which last month's unspent credits are still used, first. */
  graceDays: number;
  /** Credits per photo for each kind of work. */
  rates: { analyse: number; preview: number; saveUpTo24mp: number; saveUpTo50mp: number; tiff16: number };
  /** Top-ups on sale: price in pence and the credits it adds (no bonus, so every size keeps the same margin). */
  topUps: { pence: number; credits: number }[];
  /** Most credits one account may spend in a day (abuse limit; the control plane enforces it). */
  dailyLimit: number;
}

export const DEFAULT_CREDIT_RULES: CreditRules = {
  monthly: { basic: 50, pro: 2000, plus: 2000 },
  graceDays: 7,
  rates: { analyse: 1, preview: 3, saveUpTo24mp: 5, saveUpTo50mp: 10, tiff16: 40 },
  topUps: [{ pence: 500, credits: 5000 }, { pence: 1000, credits: 10000 }, { pence: 2000, credits: 20000 }],
  dailyLimit: 500,
};

const DAY_MS = 86_400_000;
const whole = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const within = (n: unknown, lo: number, hi: number, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;

/** Owner-set rules (from /admin or the server's answer), each value checked and kept in a sane range; the rest default. */
export function readCreditRules(value: unknown): CreditRules {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof CreditRules, unknown>>;
  const d = DEFAULT_CREDIT_RULES;
  const m = (v.monthly && typeof v.monthly === 'object' ? v.monthly : {}) as Record<string, unknown>;
  const r = (v.rates && typeof v.rates === 'object' ? v.rates : {}) as Record<string, unknown>;
  const topUps = Array.isArray(v.topUps)
    ? v.topUps.map((t) => ({ pence: within((t as { pence?: unknown })?.pence, 0, 100_000, 0), credits: within((t as { credits?: unknown })?.credits, 0, 10_000_000, 0) }))
      .filter((t) => t.pence >= 100 && t.credits > 0).slice(0, 6)
    : [];
  return {
    monthly: {
      basic: within(m.basic, 0, 100_000, d.monthly.basic),
      pro: within(m.pro, 0, 1_000_000, d.monthly.pro),
      plus: within(m.plus, 0, 1_000_000, d.monthly.plus),
    },
    graceDays: within(v.graceDays, 0, 14, d.graceDays),
    rates: {
      analyse: within(r.analyse, 1, 1000, d.rates.analyse),
      preview: within(r.preview, 1, 1000, d.rates.preview),
      saveUpTo24mp: within(r.saveUpTo24mp, 1, 1000, d.rates.saveUpTo24mp),
      saveUpTo50mp: within(r.saveUpTo50mp, 1, 1000, d.rates.saveUpTo50mp),
      tiff16: within(r.tiff16, 1, 10_000, d.rates.tiff16),
    },
    topUps: topUps.length ? topUps : d.topUps.map((t) => ({ ...t })),
    dailyLimit: within(v.dailyLimit, 0, 1_000_000, d.dailyLimit),
  };
}

/** Start of the month (UTC) that holds `nowMs`. */
export function monthStartMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
}
export function nextMonthStartMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}
export function previousMonthStartMs(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1);
}

/** One month's allowance as the control plane records it. `included` is fixed when the month is first opened. */
export interface MonthRecord {
  /** Credits this month included when it opened (the plan's allowance then). */
  included: number;
  /** Credits taken from this month's own allowance. */
  monthlyUsed: number;
  /** Credits taken this month from last month's leftover (during the grace days). */
  graceUsed: number;
}

export interface CreditState {
  plan: CreditPlan;
  /** Signed in with a verified email (Basic's free credits need it; a paid plan does not). */
  verified: boolean;
  /** This month's record, or null when nothing opened it yet. */
  thisMonth: MonthRecord | null;
  /** Last month's record, or null: no record means no grace (a first month never doubles up). */
  lastMonth: MonthRecord | null;
  /** Prepaid balance in ledger millicredits (cloudBalance.ts). */
  topUpMillicredits: number;
  nowMs: number;
}

export interface CreditWallet {
  plan: CreditPlan;
  /** Credits this month includes. */
  monthlyIncluded: number;
  /** Of those, still unspent. */
  monthlyLeft: number;
  /** Last month's unspent credits still usable (first) until `graceEndsAtMs`; 0 outside the grace days. */
  graceLeft: number;
  graceEndsAtMs: number | null;
  /** Top-up credits: they never expire. */
  topUpLeft: number;
  /** Everything spendable now. */
  total: number;
  /** When this month's credits end and the next month's begin. */
  resetsAtMs: number;
  /** Basic without a verified sign-in: no monthly credits until the person signs in and verifies their email. */
  needsVerifiedSignIn: boolean;
}

/** What the plan includes for this person this month. */
export function includedFor(plan: CreditPlan, verified: boolean, rules: CreditRules = DEFAULT_CREDIT_RULES): number {
  if (plan === 'basic' && !verified) return 0;
  return rules.monthly[plan] ?? 0;
}

export function creditWallet(state: CreditState, rules: CreditRules = DEFAULT_CREDIT_RULES): CreditWallet {
  const start = monthStartMs(state.nowMs);
  const included = state.thisMonth ? whole(state.thisMonth.included) : includedFor(state.plan, state.verified, rules);
  const monthlyLeft = Math.max(0, included - whole(state.thisMonth?.monthlyUsed));
  const graceEnds = start + rules.graceDays * DAY_MS;
  const inGrace = rules.graceDays > 0 && state.nowMs < graceEnds && !!state.lastMonth;
  const lastLeft = state.lastMonth ? Math.max(0, whole(state.lastMonth.included) - whole(state.lastMonth.monthlyUsed)) : 0;
  const graceLeft = inGrace ? Math.max(0, lastLeft - whole(state.thisMonth?.graceUsed)) : 0;
  const topUpLeft = Math.floor(whole(state.topUpMillicredits) / MILLICREDITS_PER_CREDIT);
  return {
    plan: state.plan,
    monthlyIncluded: included,
    monthlyLeft,
    graceLeft,
    graceEndsAtMs: graceLeft > 0 ? graceEnds : null,
    topUpLeft,
    total: graceLeft + monthlyLeft + topUpLeft,
    resetsAtMs: nextMonthStartMs(state.nowMs),
    needsVerifiedSignIn: state.plan === 'basic' && !state.verified,
  };
}

export interface CreditSpend {
  fromGrace: number;
  fromMonthly: number;
  fromTopUp: number;
  /** Credits the wallet cannot cover. More than 0: the work does not run in the cloud. */
  short: number;
}

/** How `credits` would be paid: last month's first (grace), then this month's, then top-up. */
export function splitSpend(wallet: Pick<CreditWallet, 'graceLeft' | 'monthlyLeft' | 'topUpLeft'>, credits: number): CreditSpend {
  let left = whole(credits);
  const fromGrace = Math.min(left, wallet.graceLeft); left -= fromGrace;
  const fromMonthly = Math.min(left, wallet.monthlyLeft); left -= fromMonthly;
  const fromTopUp = Math.min(left, wallet.topUpLeft); left -= fromTopUp;
  return { fromGrace, fromMonthly, fromTopUp, short: left };
}

/** One photo's cloud work: the stage and, for a save, its size in megapixels (unknown is charged as the larger size). */
export interface CreditItem { stage: CreditStage; megapixels?: number | null }

export function creditsFor(item: CreditItem, rules: CreditRules = DEFAULT_CREDIT_RULES): number {
  switch (item.stage) {
    case 'analyse': return rules.rates.analyse;
    case 'preview': return rules.rates.preview;
    case 'tiff16': return rules.rates.tiff16;
    case 'save': return saveCredits(item.megapixels, rules);
  }
}

/** Above 50 MP a save costs one more 50 MP step per 50 MP started, so a huge stitched file never costs the same as a 45 MP one. */
export function saveCredits(megapixels: number | null | undefined, rules: CreditRules = DEFAULT_CREDIT_RULES): number {
  const mp = typeof megapixels === 'number' && Number.isFinite(megapixels) && megapixels > 0 ? megapixels : null;
  if (mp === null) return rules.rates.saveUpTo50mp;
  if (mp <= 24) return rules.rates.saveUpTo24mp;
  return rules.rates.saveUpTo50mp * Math.max(1, Math.ceil(mp / 50));
}

export interface JobCredits {
  /** Credits the job is estimated to use (an estimate: work that ends up done on the device is refunded). */
  credits: number;
  spend: CreditSpend;
  /** Everything spendable once the job has run. */
  leftAfter: number;
  canRun: boolean;
}

/** A cloud job's cost before it starts, against the wallet. */
export function estimateJob(items: readonly CreditItem[], wallet: CreditWallet, rules: CreditRules = DEFAULT_CREDIT_RULES): JobCredits {
  const credits = items.reduce((sum, item) => sum + creditsFor(item, rules), 0);
  const spend = splitSpend(wallet, credits);
  return { credits, spend, leftAfter: Math.max(0, wallet.total - credits), canRun: spend.short === 0 };
}

/** Megapixels of a developed picture, or null when unknown. */
export function megapixelsOf(pixels: { width: number; height: number } | null | undefined): number | null {
  if (!pixels || !(pixels.width > 0) || !(pixels.height > 0)) return null;
  return (pixels.width * pixels.height) / 1e6;
}

/** Pro and Pro Plus may change or remove the watermark; Basic (and anyone not known to be paid) keeps the InFlight kite. */
export const markLockedFor = (plan: CreditPlan): boolean => plan !== 'pro' && plan !== 'plus';

/** The control plane's `/v1/me/credits` answer, checked. Null when it is not a credits answer. */
export interface CreditsAnswer { plan: CreditPlan; wallet: CreditWallet; rules: CreditRules }

export function creditsFromServer(body: unknown): CreditsAnswer | null {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const plan = b.plan;
  if (plan !== 'basic' && plan !== 'pro' && plan !== 'plus') return null;
  const w = (b.wallet && typeof b.wallet === 'object' ? b.wallet : null) as Record<string, unknown> | null;
  if (!w) return null;
  const graceLeft = whole(w.graceLeft), monthlyLeft = whole(w.monthlyLeft), topUpLeft = whole(w.topUpLeft);
  const graceEnds = whole(w.graceEndsAtMs);
  return {
    plan,
    rules: readCreditRules(b.rules),
    wallet: {
      plan,
      monthlyIncluded: whole(w.monthlyIncluded),
      monthlyLeft,
      graceLeft,
      graceEndsAtMs: graceLeft > 0 && graceEnds > 0 ? graceEnds : null,
      topUpLeft,
      total: graceLeft + monthlyLeft + topUpLeft,
      resetsAtMs: whole(w.resetsAtMs),
      needsVerifiedSignIn: w.needsVerifiedSignIn === true,
    },
  };
}
