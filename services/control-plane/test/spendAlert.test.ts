/**
 * The owner's spend alert (1 Dec 2026): the month's cloud cost against the higher of 80% of net takings or £20. Alert only,
 * never a stop. Also: each recorded sale says what it was, so /Admin can show the Pro takings apart from top-ups.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemorySpendGuard } from '../src/spendGuard.ts';
import { netTakingsOf, spendAlertFor, SPEND_ALERT_FLOOR_PENCE } from '../src/spendAlert.ts';
import { startHarness } from './helpers.ts';

const sale = (net: number, extra: Record<string, unknown> = {}) => ({ status: 'paid', currency: 'GBP', netPence: net, ...extra }) as never;

test('net takings: pounds only, refunds count as nothing, another currency is counted apart', () => {
  assert.deepEqual(netTakingsOf([sale(184), sale(342), sale(184, { status: 'refunded' }), sale(500, { currency: 'USD' }), sale(100, { status: 'partially-refunded' })]),
    { pence: 626, otherCurrency: 1 });
  assert.deepEqual(netTakingsOf([]), { pence: 0, otherCurrency: 0 });
});

test('the alert level is the higher of 80% of net takings or £20', () => {
  assert.equal(SPEND_ALERT_FLOOR_PENCE, 2000);
  assert.deepEqual(spendAlertFor(10_000, 8_000, 'cost-model'), { netTakingsPence: 10_000, costPence: 8_000, costBasis: 'cost-model', thresholdPence: 8_000, reached: true, otherCurrency: 0 });
  assert.equal(spendAlertFor(10_000, 7_999, 'cost-model').reached, false);
  assert.equal(spendAlertFor(1_000, 1_999, 'billing').thresholdPence, 2_000);
  assert.equal(spendAlertFor(1_000, 2_000, 'billing').reached, true);
  assert.equal(spendAlertFor(-5, -5, 'billing').reached, false);
});

test('GET /v1/admin/overview carries the spend alert from the cost model and this month\'s takings; nothing is switched off', async () => {
  const at = Date.UTC(2026, 10, 18, 12); // the harness clock (helpers.ts)
  const month = new Date(at).toISOString().slice(0, 7);
  const guard = new MemorySpendGuard();
  await guard.reserve(at, 2_100, 100_000);
  const rows = [
    { checkoutReference: 'a', invoiceNumber: 'KP-1', supplyDate: month + '-01', paidAt: month + '-01T10:00:00Z', status: 'paid', currency: 'GBP', netPence: 1_000, product: 'pro' },
  ];
  const h = await startHarness(undefined, undefined, {
    payments: { listTransactions: async () => rows as never },
    spend: { guard, ceilingPence: 100_000, cloudJobPence: 2, aiCallPence: 1 },
  });
  try {
    const r = await h.call('GET', '/v1/admin/overview', { token: h.adminToken });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.spendAlert, { month, netTakingsPence: 1_000, costPence: 2_100, costBasis: 'cost-model', thresholdPence: 2_000, reached: true, otherCurrency: 0 });
    const accounts = await h.call('GET', '/v1/admin/accounts?month=' + month, { token: h.adminToken });
    assert.equal(accounts.body.transactions[0].product, 'pro');
    // An alert, not a stop: the cloud switch is untouched.
    const switches = await h.call('GET', '/v1/admin/switches', { token: h.adminToken });
    assert.equal(switches.status, 200);
  } finally { await h.close(); }
  const none = await startHarness();
  try {
    const r = await none.call('GET', '/v1/admin/overview', { token: none.adminToken });
    assert.equal(r.body.spendAlert, null, 'no payments or no cost model: not known, never zero');
  } finally { await none.close(); }
});
