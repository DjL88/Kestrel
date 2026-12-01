import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creditWallet, creditsFromServer, estimateJob, includedFor, markLockedFor, megapixelsOf, readCreditRules, saveCredits, splitSpend,
  DEFAULT_CREDIT_RULES, MILLICREDITS_PER_CREDIT, type CreditState,
} from './credits';
import { finishOf, lockedWatermark, newShareDoc, photoShare, shareOutputs, applyFinish, withMarkLock } from './shareDoc';

const DEC_3 = Date.UTC(2026, 11, 3, 12);
const DEC_20 = Date.UTC(2026, 11, 20, 12);
const state = (over: Partial<CreditState> = {}): CreditState => ({
  plan: 'pro', verified: true, thisMonth: null, lastMonth: null, topUpMillicredits: 0, nowMs: DEC_20, ...over,
});

test('owner numbers: Basic 50 a month, Pro 2,000, and £5 = 5,000 top-up credits (1 credit = 0.1p = 100 millicredits)', () => {
  assert.equal(DEFAULT_CREDIT_RULES.monthly.basic, 50);
  assert.equal(DEFAULT_CREDIT_RULES.monthly.pro, 2000);
  assert.equal(MILLICREDITS_PER_CREDIT, 100);
  // £5 is 500p = 500,000 millicredits in the existing balance.
  assert.equal(creditWallet(state({ topUpMillicredits: 500_000 })).topUpLeft, 5000);
  assert.deepEqual(DEFAULT_CREDIT_RULES.topUps.map((t) => t.credits / t.pence), [10, 10, 10], 'no bonus: every size is 10 credits a penny');
});

test('Basic needs a verified sign-in for its monthly credits; a paid plan does not', () => {
  assert.equal(includedFor('basic', false), 0);
  assert.equal(includedFor('basic', true), 50);
  assert.equal(includedFor('pro', false), 2000);
  const w = creditWallet(state({ plan: 'basic', verified: false, topUpMillicredits: 10_000 }));
  assert.equal(w.needsVerifiedSignIn, true);
  assert.equal(w.monthlyLeft, 0);
  assert.equal(w.topUpLeft, 100, 'top-up credits are still usable');
});

test('monthly credits end at the month; last month\'s unspent are used first for 7 days only; top-ups never expire', () => {
  const lastMonth = { included: 2000, monthlyUsed: 1500, graceUsed: 0 };
  const early = creditWallet(state({ nowMs: DEC_3, lastMonth, thisMonth: { included: 2000, monthlyUsed: 0, graceUsed: 100 }, topUpMillicredits: 300_000 }));
  assert.equal(early.graceLeft, 400);
  assert.equal(early.graceEndsAtMs, Date.UTC(2026, 11, 8));
  assert.equal(early.monthlyLeft, 2000);
  assert.equal(early.topUpLeft, 3000);
  assert.equal(early.total, 5400);
  assert.equal(early.resetsAtMs, Date.UTC(2027, 0, 1));
  const late = creditWallet(state({ nowMs: DEC_20, lastMonth, thisMonth: { included: 2000, monthlyUsed: 0, graceUsed: 100 }, topUpMillicredits: 300_000 }));
  assert.equal(late.graceLeft, 0, 'after 7 days last month\'s credits are gone');
  assert.equal(late.graceEndsAtMs, null);
  assert.equal(late.topUpLeft, 3000, 'top-ups stay');
  // No record for last month (a new subscriber): no grace, so a first month never doubles up.
  assert.equal(creditWallet(state({ nowMs: DEC_3 })).graceLeft, 0);
  // At most the plan's allowance can ever carry over, and only for the grace days.
  assert.ok(early.graceLeft <= DEFAULT_CREDIT_RULES.monthly.pro);
});

test('spending order: last month\'s (grace), then this month\'s, then top-up; anything short is refused', () => {
  const wallet = { graceLeft: 10, monthlyLeft: 20, topUpLeft: 30 };
  assert.deepEqual(splitSpend(wallet, 5), { fromGrace: 5, fromMonthly: 0, fromTopUp: 0, short: 0 });
  assert.deepEqual(splitSpend(wallet, 25), { fromGrace: 10, fromMonthly: 15, fromTopUp: 0, short: 0 });
  assert.deepEqual(splitSpend(wallet, 70), { fromGrace: 10, fromMonthly: 20, fromTopUp: 30, short: 10 });
  assert.deepEqual(splitSpend(wallet, -3), { fromGrace: 0, fromMonthly: 0, fromTopUp: 0, short: 0 });
});

test('job cost: analyse 1, preview 3, save 5 up to 24 MP and 10 up to 50 MP (unknown size as 50 MP), TIFF 40', () => {
  assert.equal(saveCredits(20), 5);
  assert.equal(saveCredits(45.7), 10);
  assert.equal(saveCredits(null), 10, 'unknown size is never estimated low');
  assert.equal(saveCredits(120), 30, 'a 120 MP stitch costs three 50 MP steps');
  const wallet = creditWallet(state({ plan: 'basic', thisMonth: { included: 50, monthlyUsed: 20, graceUsed: 0 } }));
  const job = estimateJob([{ stage: 'save', megapixels: 45 }, { stage: 'save', megapixels: 20 }, { stage: 'analyse' }, { stage: 'preview' }], wallet);
  assert.equal(job.credits, 19);
  assert.equal(job.canRun, true);
  assert.equal(job.leftAfter, 11);
  const tiffs = estimateJob([{ stage: 'tiff16' }], wallet);
  assert.equal(tiffs.canRun, false, '30 credits left cannot pay a 40-credit TIFF');
  assert.equal(tiffs.spend.short, 10);
  assert.equal(megapixelsOf({ width: 8256, height: 5504 })?.toFixed(1), '45.4');
  assert.equal(megapixelsOf(null), null);
});

test('owner-set rules are clamped and fall back to the defaults', () => {
  const r = readCreditRules({ monthly: { basic: -5, pro: 3000 }, rates: { tiff16: 0, analyse: 'x' }, graceDays: 99, topUps: [{ pence: 50, credits: 9 }] });
  assert.equal(r.monthly.basic, 0);
  assert.equal(r.monthly.pro, 3000);
  assert.equal(r.monthly.plus, 2000);
  assert.equal(r.rates.tiff16, 1);
  assert.equal(r.rates.analyse, 1);
  assert.equal(r.graceDays, 14);
  assert.deepEqual(r.topUps, DEFAULT_CREDIT_RULES.topUps, 'a top-up under £1 is refused, so the defaults stand');
  assert.deepEqual(readCreditRules(null), DEFAULT_CREDIT_RULES);
});

test('the server answer is checked: a non-plan is refused and the total is recomputed, never trusted', () => {
  assert.equal(creditsFromServer({ plan: 'gold', wallet: {} }), null);
  assert.equal(creditsFromServer({ plan: 'pro' }), null);
  const got = creditsFromServer({ plan: 'basic', wallet: { monthlyIncluded: 50, monthlyLeft: 40, graceLeft: 0, topUpLeft: 5, total: 999999, resetsAtMs: 1, needsVerifiedSignIn: false } });
  assert.equal(got?.wallet.total, 45);
  assert.equal(got?.rules.monthly.pro, 2000);
});

test('Basic keeps the InFlight kite on every shape; its size and place still change; Pro unlocks', () => {
  assert.equal(markLockedFor('basic'), true);
  assert.equal(markLockedFor('pro'), false);
  assert.equal(markLockedFor('plus'), false);
  const own = applyFinish(newShareDoc(), 'a', 'frame', 'all-shapes', (f) => ({ ...f, watermark: { kind: 'signature', text: 'Sam', size: 0.1, opacity: 0.5, at: 'top-left' } }));
  const locked = withMarkLock(own, true);
  const mark = finishOf(photoShare(locked, 'a'), 'frame').watermark;
  assert.equal(mark.kind, 'kite');
  assert.equal(mark.text, '');
  assert.equal(mark.size, 0.1);
  assert.equal(mark.at, 'top-left');
  // A photo not opened yet (the template) is locked too.
  assert.equal(finishOf(photoShare(locked, 'other'), 'frame').watermark.kind, 'kite');
  // With nothing else on it, the "With overlay" copy exists because the kite is on it.
  assert.deepEqual(shareOutputs(withMarkLock(newShareDoc(), true), ['a'], true).map((o) => o.overlay), [false, true]);
  // Pro: the person's own mark is back, untouched.
  const unlocked = withMarkLock(locked, false);
  assert.equal(finishOf(photoShare(unlocked, 'a'), 'frame').watermark.kind, 'signature');
  assert.equal(unlocked.markLocked, undefined);
  assert.equal(withMarkLock(locked, true), locked, 'no change, same object');
  assert.equal(lockedWatermark({ kind: 'image', text: '', imageData: 'data:image/png;base64,AA', size: 0.05, opacity: 1, at: 'centre' }).imageData, undefined);
});
