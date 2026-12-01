import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryCloudBalance } from '../src/cloudBalance.ts';
import { FirestoreCreditMonths, MemoryCreditMonths, readWallet, refundCredits, spendCredits, type CreditMonths } from '../src/creditAllowance.ts';
import { DEFAULT_CREDIT_RULES } from '../../../src/core/credits.ts';
import { MemoryFirestore } from './memoryFirestore.ts';
import { startHarness } from './helpers.ts';

const NOV_20 = Date.UTC(2026, 10, 20, 12);
const DEC_3 = Date.UTC(2026, 11, 3, 12);
const DEC_10 = Date.UTC(2026, 11, 10, 12);

for (const [name, make] of [['memory', () => new MemoryCreditMonths()], ['firestore', () => new FirestoreCreditMonths(new MemoryFirestore())]] as const) {
  test(`${name}: runs are used month → rollover (capped) → wallet, keyed once, all or nothing, refunded once`, async () => {
    const months: CreditMonths = make();
    const balance = new MemoryCloudBalance();
    const deps = { months, balance, rules: DEFAULT_CREDIT_RULES };
    // November: monthly Pro uses 300 of 1,000, so 700 are unused; only 200 roll over.
    assert.equal((await spendCredits(deps, 'a', 'pro', true, 300, 'nov-1', NOV_20)).ok, true);
    // 5 pound top-up = 500p = 500,000 millicredits = 2,000 runs.
    await balance.credit('a', 500_000, 'topup:1');
    const w = await readWallet(deps, 'a', 'pro', true, DEC_3);
    assert.deepEqual([w.monthlyLeft, w.graceLeft, w.topUpLeft, w.total], [1000, 200, 2000, 3200]);
    const s1 = await spendCredits(deps, 'a', 'pro', true, 1300, 'dec-1', DEC_3);
    assert.deepEqual(s1, { ok: true, spend: { fromGrace: 200, fromMonthly: 1000, fromTopUp: 100, short: 0 } });
    assert.equal(await balance.millicredits('a'), 475_000);
    // A retry is not charged twice.
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 1300, 'dec-1', DEC_3), s1);
    assert.equal(await balance.millicredits('a'), 475_000);
    // More than is left: nothing is taken.
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 5000, 'dec-2', DEC_3), { ok: false, reason: 'not-enough' });
    assert.equal((await readWallet(deps, 'a', 'pro', true, DEC_3)).total, 1900);
    // Failed or stopped work: everything comes back, once.
    assert.deepEqual(await refundCredits(deps, 'a', 'dec-1'), { fromGrace: 200, fromMonthly: 1000, fromTopUp: 100, short: 0 });
    assert.equal(await refundCredits(deps, 'a', 'dec-1'), null);
    assert.equal(await balance.millicredits('a'), 500_000);
    assert.equal((await readWallet(deps, 'a', 'pro', true, DEC_3)).total, 3200);
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 1, 'dec-1', DEC_3), { ok: false, reason: 'key-refunded' }, 'a refunded key is never charged again');
    // After 7 days the monthly plan's rollover is gone; the annual plan keeps up to 500 for 30 days; top-ups stay.
    const later = await readWallet(deps, 'a', 'pro', true, DEC_10);
    assert.deepEqual([later.graceLeft, later.monthlyLeft, later.topUpLeft], [0, 1000, 2000]);
    const annual = await readWallet(deps, 'a', 'pro', true, DEC_10, 'annual');
    assert.deepEqual([annual.billing, annual.graceLeft, annual.monthlyIncluded], ['annual', 500, 1000]);
    // The annual cap also holds when spending: at most 500 from the rollover.
    const s2 = await spendCredits(deps, 'a', 'pro', true, 1600, 'dec-3', DEC_10, 'annual');
    assert.deepEqual(s2, { ok: true, spend: { fromGrace: 500, fromMonthly: 1000, fromTopUp: 100, short: 0 } });
  });
}

test('a month never shrinks: a move to Free keeps this month\'s runs, an upgrade adds Pro\'s at once, and a new subscriber gets no rollover', async () => {
  const deps = { months: new MemoryCreditMonths(), rules: DEFAULT_CREDIT_RULES };
  assert.equal((await readWallet(deps, 'b', 'pro', true, DEC_3)).monthlyIncluded, 1000);
  assert.equal((await readWallet(deps, 'b', 'basic', true, DEC_10)).monthlyIncluded, 1000);
  assert.equal((await readWallet(deps, 'u', 'basic', true, DEC_3)).monthlyIncluded, 50, 'the Free taster: 50 once signed up');
  assert.equal((await readWallet(deps, 'v', 'basic', false, DEC_3)).monthlyIncluded, 0, 'not verified: none');
  assert.equal((await readWallet(deps, 'u', 'pro', true, DEC_10)).monthlyIncluded, 1000, 'Free to Pro mid-month: Pro runs at once');
  const fresh = await readWallet(deps, 'c', 'pro', true, DEC_3);
  assert.equal(fresh.graceLeft, 0);
  // No balance service: top-up runs cannot be spent.
  assert.deepEqual(await spendCredits(deps, 'c', 'pro', true, 1001, 'k', DEC_3), { ok: false, reason: 'not-enough' });
});

test('GET /v1/me/credits and /v1/me/runs: Free 50, Pro 1,000, top-ups in runs; 401 signed out; 503 when not set up', async () => {
  const balance = new MemoryCloudBalance();
  const h = await startHarness(undefined, undefined, { cloudBalance: balance, appDeps: { credits: { months: new MemoryCreditMonths() } } });
  try {
    // The harness user holds a paid licence: Pro.
    const pro = await h.call('GET', '/v1/me/credits', { token: h.user.token });
    assert.equal(pro.status, 200);
    assert.equal(pro.body.plan, 'pro');
    assert.equal(pro.body.wallet.monthlyIncluded, 1000);
    assert.equal(pro.body.rules.monthly.basic, 50);
    assert.equal(pro.body.rules.cloudExports, false);
    const usage = await h.call('GET', '/v1/me/runs', { token: h.user.token });
    assert.equal(usage.status, 200);
    assert.equal(usage.body.plan, 'pro');
    assert.equal(usage.body.billing, 'monthly');
    assert.deepEqual(usage.body.month.included, 1000);
    assert.deepEqual(usage.body.topUp, { price: { amount: 5, currency: 'GBP' }, runs: 2000 });
    const id = await h.app.createAccount('basic@example.test', 'basic-password-123', 'user');
    const token = (await h.app.issueSession(id, 'user')).accessToken;
    await balance.credit(id, 500_000, 'topup:1');
    const free = await h.call('GET', '/v1/me/runs', { token });
    assert.equal(free.body.plan, 'free');
    assert.equal(free.body.month.included, 50);
    assert.deepEqual(free.body.wallet, { runs: 2000 });
    assert.equal(free.body.rollover, null);
    assert.equal((await h.call('GET', '/v1/me/runs', {})).status, 401);
    assert.equal((await h.call('GET', '/v1/me/credits', {})).status, 401);
  } finally { await h.close(); }
  const off = await startHarness();
  try {
    for (const path of ['/v1/me/credits', '/v1/me/runs']) {
      const r = await off.call('GET', path, { token: off.user.token });
      assert.equal(r.status, 503); assert.equal(r.body.error.code, 'CREDITS_NOT_CONFIGURED');
    }
  } finally { await off.close(); }
});

test('annual Pro: the usage answer says so and carries the larger rollover', async () => {
  const months = new MemoryCreditMonths();
  const h = await startHarness(undefined, undefined, { appDeps: { credits: { months }, subscriptionBilling: async () => 'annual' } });
  try {
    const r = await h.call('GET', '/v1/me/runs', { token: h.user.token });
    assert.equal(r.status, 200);
    assert.equal(r.body.billing, 'annual');
    assert.equal(r.body.month.included, 1000, 'never 12,000 up front');
  } finally { await h.close(); }
});

test('owner rules from the server settings are clamped before use', async () => {
  const h = await startHarness(undefined, undefined, { appDeps: { credits: { months: new MemoryCreditMonths(), rules: { monthly: { pro: 3000, basic: -1 } } } } });
  try {
    const r = await h.call('GET', '/v1/me/credits', { token: h.user.token });
    assert.equal(r.body.wallet.monthlyIncluded, 3000);
    assert.equal(r.body.rules.monthly.basic, 0);
  } finally { await h.close(); }
});
