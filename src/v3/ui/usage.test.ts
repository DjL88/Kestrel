import assert from 'node:assert/strict';
import test from 'node:test';
import { monthBar, sanitiseUsage, walletShare } from './usage';

const pro = {
  plan: 'pro', billing: 'monthly',
  month: { used: 640, included: 1000, resetsOn: '2027-01-01' },
  rollover: { runs: 120, fromMonth: '2026-11', expiresOn: '2026-12-07' },
  wallet: { runs: 1850 },
  topUp: { price: { amount: 5, currency: 'GBP' }, runs: 2000 },
  asOf: '2026-12-01T14:30:00Z',
};

test('usage: a Pro answer reads back whole; the rollover and its date come from the server, never assumed', () => {
  const u = sanitiseUsage(pro)!;
  assert.equal(u.month.included, 1000);
  assert.deepEqual(u.rollover, { runs: 120, fromMonth: '2026-11', expiresOn: '2026-12-07' });
  // The annual plan shows the same 1,000-run month (never 12,000); only its rollover differs, as the server says.
  const annual = sanitiseUsage({ ...pro, billing: 'annual', rollover: { runs: 500, fromMonth: '2026-11', expiresOn: '2026-12-31' } })!;
  assert.equal(annual.billing, 'annual');
  assert.equal(annual.month.included, 1000);
  assert.equal(annual.rollover!.runs, 500);
});

test('usage: an odd or partial answer gives no bars rather than a guessed number', () => {
  assert.equal(sanitiseUsage(null), null);
  assert.equal(sanitiseUsage({ plan: 'pro', month: { used: 'lots', included: 1000, resetsOn: '2027-01-01' } }), null);
  assert.equal(sanitiseUsage({ plan: 'gold' }), null);
  assert.equal(sanitiseUsage({ ...pro, rollover: { runs: 0, fromMonth: '2026-11', expiresOn: '2026-12-07' } })!.rollover, null);
  assert.equal(sanitiseUsage({ plan: 'free' })!.plan, 'free');
});

test('usage: the month bar fills this month first, the rollover after; paused only when the wallet is empty too', () => {
  const bar = monthBar(sanitiseUsage(pro)!);
  assert.equal(bar.left, 480);
  assert.ok(Math.abs(bar.usedShare - 640 / 1120) < 1e-9);
  assert.ok(Math.abs(bar.rolloverShare - 120 / 1120) < 1e-9);
  assert.equal(bar.paused, false);
  const spent = monthBar(sanitiseUsage({ ...pro, month: { ...pro.month, used: 1200 }, wallet: { runs: 0 } })!);
  assert.equal(spent.monthEmpty, true);
  assert.equal(spent.paused, true);
  const onWallet = monthBar(sanitiseUsage({ ...pro, month: { ...pro.month, used: 1200 } })!);
  assert.equal(onWallet.paused, false, 'the wallet carries on when the month is used up');
});

test('usage: the wallet bar is measured against one top-up, or the wallet when it holds more', () => {
  assert.equal(walletShare(sanitiseUsage({ ...pro, wallet: { runs: 1000 } })!), 0.5);
  assert.equal(walletShare(sanitiseUsage({ ...pro, wallet: { runs: 5000 } })!), 1);
});

test('usage: Free (50 runs a month once signed up) reads back with its own month and no rollover', () => {
  const free = sanitiseUsage({ plan: 'free', billing: null, month: { used: 12, included: 50, resetsOn: '2027-01-01' }, rollover: null, wallet: { runs: 0 }, topUp: null, asOf: '' })!;
  assert.equal(free.plan, 'free');
  assert.equal(free.month.included, 50);
  assert.equal(free.rollover, null);
  assert.equal(monthBar(free).left, 38);
});
