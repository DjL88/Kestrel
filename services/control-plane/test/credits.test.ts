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
  test(`${name}: spending order grace → month → top-up, keyed once, all or nothing, refunded once`, async () => {
    const months: CreditMonths = make();
    const balance = new MemoryCloudBalance();
    const deps = { months, balance, rules: DEFAULT_CREDIT_RULES };
    // November: Pro spends 1,700 of 2,000.
    assert.equal((await spendCredits(deps, 'a', 'pro', true, 1700, 'nov-1', NOV_20)).ok, true);
    // £5 top-up = 500p = 500,000 millicredits = 5,000 credits.
    await balance.credit('a', 500_000, 'topup:1');
    // 3 December: last month's 300 first, then December's.
    const w = await readWallet(deps, 'a', 'pro', true, DEC_3);
    assert.deepEqual([w.graceLeft, w.monthlyLeft, w.topUpLeft, w.total], [300, 2000, 5000, 7300]);
    const s1 = await spendCredits(deps, 'a', 'pro', true, 2400, 'dec-1', DEC_3);
    assert.deepEqual(s1, { ok: true, spend: { fromGrace: 300, fromMonthly: 2000, fromTopUp: 100, short: 0 } });
    assert.equal(await balance.millicredits('a'), 490_000);
    // A retry is not charged twice.
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 2400, 'dec-1', DEC_3), s1);
    assert.equal(await balance.millicredits('a'), 490_000);
    // More than is left: nothing is taken.
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 5000, 'dec-2', DEC_3), { ok: false, reason: 'not-enough' });
    assert.equal((await readWallet(deps, 'a', 'pro', true, DEC_3)).total, 4900);
    // Failed or stopped work: everything comes back, once.
    assert.deepEqual(await refundCredits(deps, 'a', 'dec-1'), { fromGrace: 300, fromMonthly: 2000, fromTopUp: 100, short: 0 });
    assert.equal(await refundCredits(deps, 'a', 'dec-1'), null);
    assert.equal(await balance.millicredits('a'), 500_000);
    assert.equal((await readWallet(deps, 'a', 'pro', true, DEC_3)).total, 7300);
    assert.deepEqual(await spendCredits(deps, 'a', 'pro', true, 1, 'dec-1', DEC_3), { ok: false, reason: 'key-refunded' }, 'a refunded key is never charged again');
    // After the 7 grace days last month's credits are gone; top-ups stay.
    const later = await readWallet(deps, 'a', 'pro', true, DEC_10);
    assert.deepEqual([later.graceLeft, later.monthlyLeft, later.topUpLeft], [0, 2000, 5000]);
  });
}

test('a month never shrinks: a move to Basic keeps this month\'s credits, an upgrade adds Pro\'s at once, and a new subscriber gets no grace', async () => {
  const deps = { months: new MemoryCreditMonths(), rules: DEFAULT_CREDIT_RULES };
  assert.equal((await readWallet(deps, 'b', 'pro', true, DEC_3)).monthlyIncluded, 2000);
  assert.equal((await readWallet(deps, 'b', 'basic', true, DEC_10)).monthlyIncluded, 2000);
  assert.equal((await readWallet(deps, 'u', 'basic', true, DEC_3)).monthlyIncluded, 50);
  assert.equal((await readWallet(deps, 'u', 'pro', true, DEC_10)).monthlyIncluded, 2000, 'Basic to Pro mid-month: Pro credits at once');
  const fresh = await readWallet(deps, 'c', 'pro', true, DEC_3);
  assert.equal(fresh.graceLeft, 0);
  // No balance service: top-up credits cannot be spent.
  assert.deepEqual(await spendCredits(deps, 'c', 'pro', true, 2001, 'k', DEC_3), { ok: false, reason: 'not-enough' });
});

test('GET /v1/me/credits: Basic 50 a month, Pro 2,000, top-ups in credits; 503 when not set up', async () => {
  const balance = new MemoryCloudBalance();
  const h = await startHarness(undefined, undefined, { cloudBalance: balance, appDeps: { credits: { months: new MemoryCreditMonths() } } });
  try {
    // The harness user holds a paid licence: Pro.
    const pro = await h.call('GET', '/v1/me/credits', { token: h.user.token });
    assert.equal(pro.status, 200);
    assert.equal(pro.body.plan, 'pro');
    assert.equal(pro.body.wallet.monthlyIncluded, 2000);
    assert.equal(pro.body.rules.monthly.basic, 50);
    const id = await h.app.createAccount('basic@example.test', 'basic-password-123', 'user');
    const token = (await h.app.issueSession(id, 'user')).accessToken;
    await balance.credit(id, 500_000, 'topup:1');
    const basic = await h.call('GET', '/v1/me/credits', { token });
    assert.equal(basic.body.plan, 'basic');
    assert.equal(basic.body.wallet.monthlyIncluded, 50);
    assert.equal(basic.body.wallet.topUpLeft, 5000);
    assert.equal(basic.body.wallet.total, 5050);
    assert.equal((await h.call('GET', '/v1/me/credits', {})).status, 401);
  } finally { await h.close(); }
  const off = await startHarness();
  try {
    const r = await off.call('GET', '/v1/me/credits', { token: off.user.token });
    assert.equal(r.status, 503); assert.equal(r.body.error.code, 'CREDITS_NOT_CONFIGURED');
  } finally { await off.close(); }
});

test('owner rules from the server settings are clamped before use', async () => {
  const h = await startHarness(undefined, undefined, { appDeps: { credits: { months: new MemoryCreditMonths(), rules: { monthly: { pro: 3000, basic: -1 } } } } });
  try {
    const r = await h.call('GET', '/v1/me/credits', { token: h.user.token });
    assert.equal(r.body.wallet.monthlyIncluded, 3000);
    assert.equal(r.body.rules.monthly.basic, 0);
  } finally { await h.close(); }
});
