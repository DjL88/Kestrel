/**
 * Monthly cloud credits (owner, 1 December 2026; rules and arithmetic in src/core/credits.ts). Each account has one
 * record per month (UTC): what the month included when it opened, what was spent from it, and what was spent from last
 * month's leftover in the grace days. Top-up credits are not here: they stay in money in the prepaid balance
 * (cloudBalance.ts, 1 credit = 100 millicredits), which never expires.
 *
 * `spend` is keyed like the balance: the same key is charged once, so a retried request never charges twice, and
 * `refund` gives back exactly what that key took (work that failed, was stopped, or ended up done on the device).
 * Nothing calls `spend` from the app: the per-job ticket for the processing service (#2122 step 4) will, on the server.
 */
import { creditWallet, monthStartMs, previousMonthStartMs, rolloverOf, splitSpend, includedFor, MILLICREDITS_PER_CREDIT, type CreditBilling, type CreditPlan, type CreditRules, type CreditSpend, type CreditWallet, type MonthRecord } from '../../../src/core/credits.ts';
import type { CloudBalance } from './cloudBalance.ts';
import type { FirestoreLike } from './firestoreStore.ts';
import { docId } from './firestoreStore.ts';

export interface SpendRecord { accountId: string; monthStartMs: number; fromGrace: number; fromMonthly: number; fromTopUp: number; refunded: boolean }

export interface CreditMonths {
  month(accountId: string, monthStartMs: number): Promise<MonthRecord | null>;
  /** Opens the month with `included` if it has no record yet. An open month never shrinks (a move to Basic keeps this month's), and grows on an upgrade. */
  open(accountId: string, monthStartMs: number, included: number): Promise<MonthRecord>;
  /** Takes `grace` and `monthly` from the month if both are still there. True when taken now or already under this key. */
  take(accountId: string, monthStartMs: number, grace: number, monthly: number, lastMonthLeft: number, key: string, fromTopUp: number): Promise<boolean>;
  /** The spend recorded under `key`, or null. */
  spent(accountId: string, key: string): Promise<SpendRecord | null>;
  /** Gives back what `key` took from its month, once. True when given back now. */
  giveBack(accountId: string, key: string): Promise<SpendRecord | null>;
}

const whole = (n: number) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
const emptyMonth = (included: number): MonthRecord => ({ included: whole(included), monthlyUsed: 0, graceUsed: 0 });
const fits = (m: MonthRecord, grace: number, monthly: number, lastMonthLeft: number) =>
  m.graceUsed + grace <= lastMonthLeft && m.monthlyUsed + monthly <= m.included;

export class MemoryCreditMonths implements CreditMonths {
  private months = new Map<string, MonthRecord>();
  private spends = new Map<string, SpendRecord>();
  private k = (accountId: string, start: number) => `${accountId}|${start}`;
  async month(accountId: string, start: number) { const m = this.months.get(this.k(accountId, start)); return m ? { ...m } : null; }
  async open(accountId: string, start: number, included: number) {
    const key = this.k(accountId, start);
    const m = this.months.get(key);
    if (!m) this.months.set(key, emptyMonth(included));
    else if (whole(included) > m.included) m.included = whole(included);
    return { ...this.months.get(key)! };
  }
  async take(accountId: string, start: number, grace: number, monthly: number, lastMonthLeft: number, key: string, fromTopUp: number) {
    if (this.spends.has(`${accountId}|${key}`)) return true;
    const m = this.months.get(this.k(accountId, start));
    if (!m || !fits(m, whole(grace), whole(monthly), whole(lastMonthLeft))) return false;
    m.graceUsed += whole(grace); m.monthlyUsed += whole(monthly);
    this.spends.set(`${accountId}|${key}`, { accountId, monthStartMs: start, fromGrace: whole(grace), fromMonthly: whole(monthly), fromTopUp: whole(fromTopUp), refunded: false });
    return true;
  }
  async spent(accountId: string, key: string) { const s = this.spends.get(`${accountId}|${key}`); return s ? { ...s } : null; }
  async giveBack(accountId: string, key: string) {
    const s = this.spends.get(`${accountId}|${key}`);
    if (!s || s.refunded) return null;
    const m = this.months.get(this.k(accountId, s.monthStartMs));
    if (m) { m.graceUsed = Math.max(0, m.graceUsed - s.fromGrace); m.monthlyUsed = Math.max(0, m.monthlyUsed - s.fromMonthly); }
    s.refunded = true;
    return { ...s };
  }
}

/** `credit_months/{account|monthStart}` per month; `credit_spends/{account|key}` per spend. */
export class FirestoreCreditMonths implements CreditMonths {
  constructor(private readonly db: FirestoreLike) {}
  private monthRef(accountId: string, start: number) { return this.db.collection('credit_months').doc(docId(accountId, String(start))); }
  private spendRef(accountId: string, key: string) { return this.db.collection('credit_spends').doc(docId(accountId, key)); }
  private static read(data: unknown): MonthRecord {
    const d = (data ?? {}) as Partial<MonthRecord>;
    return { included: whole(Number(d.included)), monthlyUsed: whole(Number(d.monthlyUsed)), graceUsed: whole(Number(d.graceUsed)) };
  }
  async month(accountId: string, start: number) {
    const snap = await this.monthRef(accountId, start).get();
    return snap.exists ? FirestoreCreditMonths.read(snap.data()) : null;
  }
  async open(accountId: string, start: number, included: number) {
    return this.db.runTransaction(async (tx) => {
      const ref = this.monthRef(accountId, start);
      const snap = await tx.get(ref);
      if (snap.exists) {
        const was = FirestoreCreditMonths.read(snap.data());
        if (whole(included) <= was.included) return was;
        const grown = { ...was, included: whole(included) };
        tx.set(ref, { accountId, monthStartMs: start, ...grown });
        return grown;
      }
      const m = emptyMonth(included);
      tx.set(ref, { accountId, monthStartMs: start, ...m });
      return m;
    });
  }
  async take(accountId: string, start: number, grace: number, monthly: number, lastMonthLeft: number, key: string, fromTopUp: number) {
    return this.db.runTransaction(async (tx) => {
      const spendRef = this.spendRef(accountId, key);
      if ((await tx.get(spendRef)).exists) return true;
      const ref = this.monthRef(accountId, start);
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const m = FirestoreCreditMonths.read(snap.data());
      if (!fits(m, whole(grace), whole(monthly), whole(lastMonthLeft))) return false;
      tx.set(ref, { accountId, monthStartMs: start, included: m.included, monthlyUsed: m.monthlyUsed + whole(monthly), graceUsed: m.graceUsed + whole(grace) });
      tx.set(spendRef, { accountId, monthStartMs: start, fromGrace: whole(grace), fromMonthly: whole(monthly), fromTopUp: whole(fromTopUp), refunded: false, key });
      return true;
    });
  }
  async spent(accountId: string, key: string) {
    const snap = await this.spendRef(accountId, key).get();
    if (!snap.exists) return null;
    const d = snap.data() as SpendRecord;
    return { accountId, monthStartMs: Number(d.monthStartMs), fromGrace: whole(Number(d.fromGrace)), fromMonthly: whole(Number(d.fromMonthly)), fromTopUp: whole(Number(d.fromTopUp)), refunded: d.refunded === true };
  }
  async giveBack(accountId: string, key: string) {
    return this.db.runTransaction(async (tx) => {
      const spendRef = this.spendRef(accountId, key);
      const spendSnap = await tx.get(spendRef);
      if (!spendSnap.exists) return null;
      const s = spendSnap.data() as SpendRecord;
      if (s.refunded === true) return null;
      const ref = this.monthRef(accountId, Number(s.monthStartMs));
      const snap = await tx.get(ref);
      if (snap.exists) {
        const m = FirestoreCreditMonths.read(snap.data());
        tx.set(ref, { accountId, monthStartMs: Number(s.monthStartMs), included: m.included, monthlyUsed: Math.max(0, m.monthlyUsed - whole(Number(s.fromMonthly))), graceUsed: Math.max(0, m.graceUsed - whole(Number(s.fromGrace))) });
      }
      tx.set(spendRef, { ...s, refunded: true });
      return { accountId, monthStartMs: Number(s.monthStartMs), fromGrace: whole(Number(s.fromGrace)), fromMonthly: whole(Number(s.fromMonthly)), fromTopUp: whole(Number(s.fromTopUp)), refunded: true };
    });
  }
}

export interface CreditDeps { months: CreditMonths; balance?: CloudBalance; rules: CreditRules }

/** The account's wallet now: opens this month (with the plan's allowance) if it is not open yet. `billing` sets the rollover. */
export async function readWallet(deps: CreditDeps, accountId: string, plan: CreditPlan, verified: boolean, nowMs: number, billing: CreditBilling = 'monthly'): Promise<CreditWallet> {
  const start = monthStartMs(nowMs);
  const thisMonth = await deps.months.open(accountId, start, includedFor(plan, verified, deps.rules));
  const lastMonth = await deps.months.month(accountId, previousMonthStartMs(nowMs));
  const topUpMillicredits = deps.balance ? await deps.balance.millicredits(accountId) : 0;
  return creditWallet({ plan, billing, verified, thisMonth, lastMonth, topUpMillicredits, nowMs }, deps.rules);
}

export type SpendResult = { ok: true; spend: CreditSpend } | { ok: false; reason: 'not-enough' | 'key-refunded' };

/**
 * Charge `credits` (runs) under `key`: this month's first, then last month's rollover, then the top-up wallet. All or nothing: when the
 * wallet cannot cover it nothing is taken and the work does not run in the cloud. A retry with the same key is free; a
 * key that was refunded is never charged again (the caller starts new work with a new key).
 */
export async function spendCredits(deps: CreditDeps, accountId: string, plan: CreditPlan, verified: boolean, credits: number, key: string, nowMs: number, billing: CreditBilling = 'monthly'): Promise<SpendResult> {
  const already = await deps.months.spent(accountId, key);
  if (already?.refunded) return { ok: false, reason: 'key-refunded' };
  if (already) return { ok: true, spend: { fromGrace: already.fromGrace, fromMonthly: already.fromMonthly, fromTopUp: already.fromTopUp, short: 0 } };
  const wallet = await readWallet(deps, accountId, plan, verified, nowMs, billing);
  const spend = splitSpend(wallet, credits);
  if (spend.short > 0 || (spend.fromTopUp > 0 && !deps.balance)) return { ok: false, reason: 'not-enough' };
  const lastMonth = await deps.months.month(accountId, previousMonthStartMs(nowMs));
  // The rollover is capped per billing (wallet.billing: Free and monthly Pro 200, annual Pro 500 by default).
  const graceCap = spend.fromGrace > 0 ? rolloverOf(lastMonth, deps.rules.rollover[wallet.billing].cap) : Number.MAX_SAFE_INTEGER;
  // The month first (it refuses if another spend got there first), then the money; the month is given back if the money refuses.
  if (!(await deps.months.take(accountId, monthStartMs(nowMs), spend.fromGrace, spend.fromMonthly, graceCap, key, spend.fromTopUp))) return { ok: false, reason: 'not-enough' };
  if (spend.fromTopUp > 0 && !(await deps.balance!.debit(accountId, spend.fromTopUp * MILLICREDITS_PER_CREDIT, `credits:${key}`))) {
    await deps.months.giveBack(accountId, key);
    return { ok: false, reason: 'not-enough' };
  }
  return { ok: true, spend };
}

/** Give back everything `key` took (failed, stopped or done on the device). Once only; a second call gives nothing. */
export async function refundCredits(deps: CreditDeps, accountId: string, key: string): Promise<CreditSpend | null> {
  const s = await deps.months.giveBack(accountId, key);
  if (!s) return null;
  if (s.fromTopUp > 0 && deps.balance) await deps.balance.credit(accountId, s.fromTopUp * MILLICREDITS_PER_CREDIT, `credits-refund:${key}`);
  return { fromGrace: s.fromGrace, fromMonthly: s.fromMonthly, fromTopUp: s.fromTopUp, short: 0 };
}
