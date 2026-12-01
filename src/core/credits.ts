/**
 * Cloud runs for Free and Pro (owner, 1 December 2026; measured costs on #890). One shared contract for the app and the
 * control plane. Pure: no network, no clock, no storage. The app only DISPLAYS and ESTIMATES with it; the control plane
 * meters and charges (services/control-plane/src/creditAllowance.ts), never the app alone. (The code still says
 * "credits"; one credit is one run.)
 *
 * What a run is: one photo through one light cloud job, such as analysing it. Heavier work counts as several runs behind
 * the scenes (`rates`: an edit preview, a full-size save, a 16-bit TIFF), weighted from the measured Cloud Run cost so
 * no job costs more than its runs bring in. Every number here is a default the owner can change in /admin
 * (readCreditRules clamps them), without a release.
 *
 * Plans (owner, 1 Dec 2026): Free keeps everything on the device and has a cloud taster of 50 runs a month once the
 * person signs up (signed out: none). Pro,
 * monthly or annual, has 1,000 runs EACH month (annual never gets 12,000 up front). Unused runs roll over into the next
 * month, capped and for a few days only: monthly Pro up to 200 for 7 days, annual Pro up to 500 for 30 days. A 5 pound
 * top-up adds 2,000 runs to the wallet, which never expires. Use order: this month's runs, then the rollover, then the
 * wallet. Running out never blocks local work and never deletes anything: cloud work runs on the device until a top-up
 * or the next month. There is no service-wide stop (owner: "Never hard stop the full service").
 */

export type CreditPlan = 'basic' | 'pro' | 'plus';
/** How a paid plan is billed. Both get the same runs each month; only the rollover differs. */
export type CreditBilling = 'monthly' | 'annual';

/** What a piece of cloud work is, for its price in credits. */
export type CreditStage = 'analyse' | 'preview' | 'save' | 'tiff16';

/** Ledger millicredits (1p = 1,000) in one run: 5 pounds buys 2,000 runs, so a run is 0.25p. */
export const MILLICREDITS_PER_CREDIT = 250;

export interface CreditRules {
  /** Runs included each month. `basic` is Free's cloud taster. Pro Plus has Pro's until the owner decides. */
  monthly: Record<CreditPlan, number>;
  /** Unused runs carried into the next month, per billing: at most `cap`, usable for `days` days from the month's start. */
  rollover: Record<CreditBilling, { cap: number; days: number }>;
  /** Credits per photo for each kind of work. */
  rates: { analyse: number; preview: number; saveUpTo24mp: number; saveUpTo50mp: number; tiff16: number };
  /** Top-ups on sale: price in pence and the credits it adds (no bonus, so every size keeps the same margin). */
  topUps: { pence: number; credits: number }[];
  /** Most credits one account may spend in a day (abuse limit; the control plane enforces it). */
  dailyLimit: number;
  /**
   * Whether full-size saves (JPEG or 16-bit TIFF) may use cloud runs at all. Off by default (owner, 1 Dec 2026: local
   * exports are measured first, and exports may be left out of cloud runs). Off: cloud runs cover checking, culling
   * and edit previews; every save is made on the device.
   */
  cloudExports: boolean;
}

export const DEFAULT_CREDIT_RULES: CreditRules = {
  monthly: { basic: 50, pro: 1000, plus: 1000 },
  rollover: { monthly: { cap: 200, days: 7 }, annual: { cap: 500, days: 30 } },
  // Weights from the measured Cloud Run cost (europe-west2, 1 Dec 2026, #890): a run nets about 0.17p, so each job is
  // weighted to cost at most about half of what its runs bring in. Proposed to the owner; changeable in /admin.
  rates: { analyse: 1, preview: 5, saveUpTo24mp: 3, saveUpTo50mp: 5, tiff16: 35 },
  topUps: [{ pence: 500, credits: 2000 }],
  // An abuse limit, not an allowance: a 2,000-photo shoot analysed twice in a day must still fit.
  dailyLimit: 10_000,
  cloudExports: false,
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
    rollover: readRollover(v.rollover, d.rollover),
    rates: {
      analyse: within(r.analyse, 1, 1000, d.rates.analyse),
      preview: within(r.preview, 1, 1000, d.rates.preview),
      saveUpTo24mp: within(r.saveUpTo24mp, 1, 1000, d.rates.saveUpTo24mp),
      saveUpTo50mp: within(r.saveUpTo50mp, 1, 1000, d.rates.saveUpTo50mp),
      tiff16: within(r.tiff16, 1, 10_000, d.rates.tiff16),
    },
    topUps: topUps.length ? topUps : d.topUps.map((t) => ({ ...t })),
    dailyLimit: within(v.dailyLimit, 0, 1_000_000, d.dailyLimit),
    cloudExports: typeof v.cloudExports === 'boolean' ? v.cloudExports : d.cloudExports,
  };
}

function readRollover(value: unknown, d: CreditRules['rollover']): CreditRules['rollover'] {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const one = (b: CreditBilling) => {
    const r = (v[b] && typeof v[b] === 'object' ? v[b] : {}) as Record<string, unknown>;
    return { cap: within(r.cap, 0, 100_000, d[b].cap), days: within(r.days, 0, 31, d[b].days) };
  };
  return { monthly: one('monthly'), annual: one('annual') };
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
  /** Runs taken this month from last month's rollover (field name kept from the first version: "grace"). */
  graceUsed: number;
}

export interface CreditState {
  plan: CreditPlan;
  /** How a paid plan is billed (sets the rollover). Absent or Free: monthly. */
  billing?: CreditBilling;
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
  billing: CreditBilling;
  /** Credits this month includes. */
  monthlyIncluded: number;
  /** Of those, still unspent. */
  monthlyLeft: number;
  /** Last month's rollover still usable (after this month's runs) until `graceEndsAtMs`: capped, 0 once expired. */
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
  const billing: CreditBilling = state.plan !== 'basic' && state.billing === 'annual' ? 'annual' : 'monthly';
  const roll = rules.rollover[billing];
  const graceEnds = start + roll.days * DAY_MS;
  const inGrace = roll.days > 0 && state.nowMs < graceEnds && !!state.lastMonth;
  const graceLeft = inGrace ? Math.max(0, rolloverOf(state.lastMonth, roll.cap) - whole(state.thisMonth?.graceUsed)) : 0;
  const topUpLeft = Math.floor(whole(state.topUpMillicredits) / MILLICREDITS_PER_CREDIT);
  return {
    plan: state.plan,
    billing,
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

/** Runs a month leaves to roll over: what it did not use of its own, never more than `cap`. */
export function rolloverOf(month: MonthRecord | null, cap: number): number {
  if (!month) return 0;
  return Math.min(whole(cap), Math.max(0, whole(month.included) - whole(month.monthlyUsed)));
}

export interface CreditSpend {
  fromGrace: number;
  fromMonthly: number;
  fromTopUp: number;
  /** Credits the wallet cannot cover. More than 0: the work does not run in the cloud. */
  short: number;
}

/** How `credits` would be paid (owner's order): this month's runs, then the rollover, then the top-up wallet. */
export function splitSpend(wallet: Pick<CreditWallet, 'graceLeft' | 'monthlyLeft' | 'topUpLeft'>, credits: number): CreditSpend {
  let left = whole(credits);
  const fromMonthly = Math.min(left, wallet.monthlyLeft); left -= fromMonthly;
  const fromGrace = Math.min(left, wallet.graceLeft); left -= fromGrace;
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
  /** The job includes full-size saves and the owner has not let saves use cloud runs: it runs on the device. */
  exportsOff?: true;
}

/** A cloud job's cost before it starts, against the wallet. */
export function estimateJob(items: readonly CreditItem[], wallet: CreditWallet, rules: CreditRules = DEFAULT_CREDIT_RULES): JobCredits {
  const credits = items.reduce((sum, item) => sum + creditsFor(item, rules), 0);
  const spend = splitSpend(wallet, credits);
  const exportsOff = !rules.cloudExports && items.some((item) => item.stage === 'save' || item.stage === 'tiff16');
  return { credits, spend, leftAfter: Math.max(0, wallet.total - credits), canRun: spend.short === 0 && !exportsOff, ...(exportsOff ? { exportsOff: true as const } : {}) };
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
      billing: w.billing === 'annual' ? 'annual' : 'monthly',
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

/**
 * GET /v1/me/runs: the two bars in Settings › Account (agreed with the V3 Settings design, 1 Dec 2026). The server owns
 * the use order and the rollover cap; the app only shows these numbers. Dates are UTC calendar days.
 */
export interface UsageAnswer {
  plan: 'free' | 'pro';
  billing: CreditBilling;
  month: { used: number; included: number; resetsOn: string };
  rollover: { runs: number; fromMonth: string; expiresOn: string } | null;
  wallet: { runs: number };
  topUp: { price: { amount: number; currency: 'GBP' }; runs: number };
  asOf: string;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function usageAnswer(wallet: CreditWallet, rules: CreditRules, nowMs: number): UsageAnswer {
  const topUp = rules.topUps[0] ?? DEFAULT_CREDIT_RULES.topUps[0];
  const rolling = wallet.graceLeft > 0 && wallet.graceEndsAtMs !== null && wallet.graceEndsAtMs > nowMs;
  return {
    plan: wallet.plan === 'basic' ? 'free' : 'pro',
    billing: wallet.billing,
    month: { used: Math.max(0, wallet.monthlyIncluded - wallet.monthlyLeft), included: wallet.monthlyIncluded, resetsOn: isoDay(wallet.resetsAtMs) },
    // Usable through the last whole day before it ends (7 days from 1 December: through 7 December).
    rollover: rolling ? { runs: wallet.graceLeft, fromMonth: isoDay(previousMonthStartMs(nowMs)).slice(0, 7), expiresOn: isoDay(wallet.graceEndsAtMs! - 1) } : null,
    wallet: { runs: wallet.topUpLeft },
    topUp: { price: { amount: topUp.pence / 100, currency: 'GBP' }, runs: topUp.credits },
    asOf: new Date(nowMs).toISOString(),
  };
}
