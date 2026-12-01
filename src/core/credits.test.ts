import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creditWallet, creditsFromServer, estimateJob, includedFor, markLockedFor, megapixelsOf, readCreditRules, rolloverOf, saveCredits, splitSpend,
  usageAnswer, DEFAULT_CREDIT_RULES, MILLICREDITS_PER_CREDIT, type CreditState,
} from './credits';
import { finishOf, lockedWatermark, newShareDoc, photoShare, shareOutputs, applyFinish, withMarkLock } from './shareDoc';

const DEC_3 = Date.UTC(2026, 11, 3, 12);
const DEC_20 = Date.UTC(2026, 11, 20, 12);
const state = (over: Partial<CreditState> = {}): CreditState => ({
  plan: 'pro', verified: true, thisMonth: null, lastMonth: null, topUpMillicredits: 0, nowMs: DEC_20, ...over,
});

test('owner numbers (1 Dec 2026): Free taster 50 once signed up, Pro 1,000 runs a month, and 5 pounds = 2,000 runs (a run = 0.25p = 250 millicredits)', () => {
  assert.equal(DEFAULT_CREDIT_RULES.monthly.basic, 50);
  assert.equal(DEFAULT_CREDIT_RULES.monthly.pro, 1000);
  assert.equal(DEFAULT_CREDIT_RULES.monthly.plus, 1000);
  assert.equal(MILLICREDITS_PER_CREDIT, 250);
  // 5 pounds is 500p = 500,000 millicredits in the existing balance.
  assert.equal(creditWallet(state({ topUpMillicredits: 500_000 })).topUpLeft, 2000);
  assert.deepEqual(DEFAULT_CREDIT_RULES.topUps, [{ pence: 500, credits: 2000 }]);
  assert.deepEqual(DEFAULT_CREDIT_RULES.rollover, { monthly: { cap: 200, days: 7 }, annual: { cap: 500, days: 30 } });
});

test('Free needs a verified sign-in for its taster; a paid plan does not; the taster is a server setting', () => {
  assert.equal(includedFor('basic', false), 0, 'signed out: no taster');
  assert.equal(includedFor('basic', true), 50);
  assert.equal(includedFor('basic', true, readCreditRules({ monthly: { basic: 0 } })), 0);
  assert.equal(includedFor('pro', false), 1000);
  const w = creditWallet(state({ plan: 'basic', verified: false, topUpMillicredits: 25_000 }));
  assert.equal(w.needsVerifiedSignIn, true);
  assert.equal(w.monthlyLeft, 0);
  assert.equal(w.topUpLeft, 100, 'top-up runs are still usable');
});

test('rollover: monthly Pro carries at most 200 for 7 days; annual at most 500 for 30 days; top-ups never expire', () => {
  const lastMonth = { included: 1000, monthlyUsed: 300, graceUsed: 0 }; // 700 unused
  const thisMonth = { included: 1000, monthlyUsed: 0, graceUsed: 50 };
  const early = creditWallet(state({ nowMs: DEC_3, lastMonth, thisMonth, topUpMillicredits: 250_000 }));
  assert.equal(early.billing, 'monthly');
  assert.equal(early.graceLeft, 150, '200 capped, 50 already used');
  assert.equal(early.graceEndsAtMs, Date.UTC(2026, 11, 8));
  assert.equal(early.monthlyLeft, 1000);
  assert.equal(early.topUpLeft, 1000);
  assert.equal(early.total, 2150);
  assert.equal(early.resetsAtMs, Date.UTC(2027, 0, 1));
  const late = creditWallet(state({ nowMs: DEC_20, lastMonth, thisMonth, topUpMillicredits: 250_000 }));
  assert.equal(late.graceLeft, 0, 'after 7 days the rollover is gone');
  assert.equal(late.graceEndsAtMs, null);
  assert.equal(late.topUpLeft, 1000, 'top-ups stay');
  const annual = creditWallet(state({ billing: 'annual', nowMs: DEC_20, lastMonth, thisMonth }));
  assert.equal(annual.billing, 'annual');
  assert.equal(annual.monthlyIncluded, 1000, 'annual gets the same 1,000 each month, never 12,000');
  assert.equal(annual.graceLeft, 450, '500 capped, 50 used, still within 30 days');
  assert.equal(annual.graceEndsAtMs, Date.UTC(2026, 11, 31));
  assert.equal(creditWallet(state({ billing: 'annual', nowMs: Date.UTC(2026, 11, 31, 1), lastMonth, thisMonth })).graceLeft, 0);
  // Free is always monthly; a first month never doubles up.
  assert.equal(creditWallet(state({ plan: 'basic', billing: 'annual' })).billing, 'monthly');
  assert.equal(creditWallet(state({ nowMs: DEC_3 })).graceLeft, 0);
  assert.equal(rolloverOf({ included: 1000, monthlyUsed: 950, graceUsed: 0 }, 200), 50, 'only what was unused');
  // The rules change without a release, within bounds.
  const r = readCreditRules({ rollover: { monthly: { cap: 300, days: 99 }, annual: { cap: -1 } } });
  assert.deepEqual(r.rollover, { monthly: { cap: 300, days: 31 }, annual: { cap: 0, days: 30 } });
});

test('use order (owner): this month\'s runs, then the rollover, then the top-up wallet; anything short is refused', () => {
  const wallet = { graceLeft: 10, monthlyLeft: 20, topUpLeft: 30 };
  assert.deepEqual(splitSpend(wallet, 5), { fromGrace: 0, fromMonthly: 5, fromTopUp: 0, short: 0 });
  assert.deepEqual(splitSpend(wallet, 25), { fromGrace: 5, fromMonthly: 20, fromTopUp: 0, short: 0 });
  assert.deepEqual(splitSpend(wallet, 70), { fromGrace: 10, fromMonthly: 20, fromTopUp: 30, short: 10 });
  assert.deepEqual(splitSpend(wallet, -3), { fromGrace: 0, fromMonthly: 0, fromTopUp: 0, short: 0 });
});

test('weighted runs: heavier jobs count as several runs behind the scenes; unknown size is never estimated low', () => {
  const r = DEFAULT_CREDIT_RULES.rates;
  assert.equal(r.analyse, 1);
  assert.ok(r.preview > r.analyse && r.saveUpTo50mp >= r.saveUpTo24mp && r.tiff16 >= r.saveUpTo50mp);
  assert.equal(saveCredits(20), r.saveUpTo24mp);
  assert.equal(saveCredits(45.7), r.saveUpTo50mp);
  assert.equal(saveCredits(null), r.saveUpTo50mp);
  assert.equal(saveCredits(120), r.saveUpTo50mp * 3, 'a 120 MP stitch costs three 50 MP steps');
  const wallet = creditWallet(state({ thisMonth: { included: 1000, monthlyUsed: 990, graceUsed: 0 } }));
  const job = estimateJob([{ stage: 'analyse' }, { stage: 'analyse' }], wallet);
  assert.equal(job.credits, 2);
  assert.equal(job.canRun, true);
  assert.equal(job.leftAfter, 8);
  assert.equal(estimateJob([{ stage: 'tiff16' }], wallet).canRun, false);
});

test('exports and cloud runs: off by default (owner, 1 Dec 2026), so saves are made on the device; on when the owner says', () => {
  assert.equal(DEFAULT_CREDIT_RULES.cloudExports, false);
  const wallet = creditWallet(state());
  const save = estimateJob([{ stage: 'save', megapixels: 45 }, { stage: 'analyse' }], wallet);
  assert.equal(save.canRun, false);
  assert.equal(save.exportsOff, true);
  assert.equal(estimateJob([{ stage: 'analyse' }, { stage: 'preview' }], wallet).exportsOff, undefined, 'checking, culling and previews still go');
  const on = readCreditRules({ cloudExports: true });
  assert.equal(on.cloudExports, true);
  assert.equal(estimateJob([{ stage: 'save', megapixels: 45 }], wallet, on).canRun, true);
  assert.equal(readCreditRules({ cloudExports: 'yes' }).cloudExports, false, 'only a real true turns it on');
  assert.equal(megapixelsOf({ width: 8256, height: 5504 })?.toFixed(1), '45.4');
  assert.equal(megapixelsOf(null), null);
});

test('owner-set rules are clamped and fall back to the defaults', () => {
  const r = readCreditRules({ monthly: { basic: -5, pro: 3000 }, rates: { tiff16: 0, analyse: 'x' }, topUps: [{ pence: 50, credits: 9 }] });
  assert.equal(r.monthly.basic, 0);
  assert.equal(r.monthly.pro, 3000);
  assert.equal(r.monthly.plus, 1000);
  assert.equal(r.rates.tiff16, 1);
  assert.equal(r.rates.analyse, 1);
  assert.deepEqual(r.topUps, DEFAULT_CREDIT_RULES.topUps, 'a top-up under 1 pound is refused, so the defaults stand');
  assert.deepEqual(readCreditRules(null), DEFAULT_CREDIT_RULES);
});

test('the server answer is checked: a non-plan is refused and the total is recomputed, never trusted', () => {
  assert.equal(creditsFromServer({ plan: 'gold', wallet: {} }), null);
  assert.equal(creditsFromServer({ plan: 'pro' }), null);
  const got = creditsFromServer({ plan: 'pro', wallet: { billing: 'annual', monthlyIncluded: 1000, monthlyLeft: 40, graceLeft: 0, topUpLeft: 5, total: 999999, resetsAtMs: 1, needsVerifiedSignIn: false } });
  assert.equal(got?.wallet.total, 45);
  assert.equal(got?.wallet.billing, 'annual');
  assert.equal(got?.rules.monthly.pro, 1000);
});

test('GET /v1/me/runs: the two bars, in the agreed shape', () => {
  const lastMonth = { included: 1000, monthlyUsed: 880, graceUsed: 0 };
  const wallet = creditWallet(state({ nowMs: DEC_3, lastMonth, thisMonth: { included: 1000, monthlyUsed: 640, graceUsed: 0 }, topUpMillicredits: 462_500 }));
  assert.deepEqual(usageAnswer(wallet, DEFAULT_CREDIT_RULES, DEC_3), {
    plan: 'pro', billing: 'monthly',
    month: { used: 640, included: 1000, resetsOn: '2027-01-01' },
    rollover: { runs: 120, fromMonth: '2026-11', expiresOn: '2026-12-07' },
    wallet: { runs: 1850 },
    topUp: { price: { amount: 5, currency: 'GBP' }, runs: 2000 },
    asOf: '2026-12-03T12:00:00.000Z',
  });
  const free = usageAnswer(creditWallet(state({ plan: 'basic', nowMs: DEC_20 })), DEFAULT_CREDIT_RULES, DEC_20);
  assert.equal(free.plan, 'free');
  assert.deepEqual(free.month, { used: 0, included: 50, resetsOn: '2027-01-01' });
  assert.equal(free.rollover, null);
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
