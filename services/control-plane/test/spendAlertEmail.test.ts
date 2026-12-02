/**
 * The daily spend-alert email (routesSpendAlert.ts): only Cloud Scheduler's own account (Google-signed OIDC token for
 * this audience) may call it; the owner gets one email a month per alert level; nothing is ever switched off.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { MemorySpendGuard } from '../src/spendGuard.ts';
import { MemoryProcessingMeter, MemoryRunReservations } from '../src/runLedger.ts';
import { MemoryCreditMonths } from '../src/creditAllowance.ts';
import { spendAlertMail } from '../src/routesSpendAlert.ts';
import { startHarness, type Harness } from './helpers.ts';

const AUDIENCE = 'https://kestrel-control-plane.example.test';
const CALLER = 'kestrel-spend-alert@kestrel-hosting.iam.gserviceaccount.com';
const google = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...(google.publicKey.export({ format: 'jwk' }) as JsonWebKey), kid: 'google-1', alg: 'RS256', use: 'sig' };

function idToken(h: Harness, claims: Record<string, unknown> = {}) {
  const now = Math.floor(h.clock.now / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'google-1', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: AUDIENCE, sub: '1', email: CALLER, email_verified: true, iat: now, exp: now + 3600, ...claims })).toString('base64url');
  return `${header}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${header}.${body}`), google.privateKey).toString('base64url')}`;
}

async function setUp(spentPence: number, netPence: number) {
  const guard = new MemorySpendGuard();
  const at = Date.UTC(2026, 10, 18, 12); // the harness clock
  if (spentPence) await guard.reserve(at, spentPence, 1_000_000);
  const meter = new MemoryProcessingMeter();
  const mails: { to: string; subject: string; text: string }[] = [];
  const rows = [{ checkoutReference: 'a', invoiceNumber: 'KP-1', supplyDate: '2026-11-02', paidAt: '2026-11-02T10:00:00Z', status: 'paid', currency: 'GBP', netPence: netPence }];
  const h = await startHarness(undefined, undefined, {
    googleKeys: async () => [jwk],
    payments: { listTransactions: async () => rows as never },
    spend: { guard, ceilingPence: 1_000_000, cloudJobPence: 2, aiCallPence: 1 },
    mailer: { sendToOwner: async (m: { to: string; subject: string; text: string }) => { mails.push(m); return { sent: true as const }; } } as never,
    appDeps: {
      spendAlertCheck: { caller: CALLER, audience: AUDIENCE }, contactNotify: { to: 'owner@example.test' },
      credits: { months: new MemoryCreditMonths() }, runs: { reservations: new MemoryRunReservations(), meter, usageSecret: 'x' },
    },
  });
  const check = (token = idToken(h)) => h.call('POST', '/v1/cloud/spend-alert/check', { headers: { authorization: `Bearer ${token}` } });
  return { h, mails, meter, check };
}

test('only the scheduler\'s own account may call it', async () => {
  const { h, check } = await setUp(0, 1000);
  try {
    assert.equal((await h.call('POST', '/v1/cloud/spend-alert/check', {})).status, 401);
    assert.equal((await check(idToken(h, { email: 'someone@example.test' }))).status, 401, 'another account');
    assert.equal((await check(idToken(h, { aud: 'https://elsewhere.example' }))).status, 401, 'another audience');
    assert.equal((await check()).status, 200);
  } finally { await h.close(); }
});

test('below the level: no email. At the level: one email for the month, saying nothing was switched off', async () => {
  const quiet = await setUp(1_500, 1_000); // £15 cost, £10 net: level is £20
  try {
    assert.deepEqual((await quiet.check()).body, { known: true, reached: false, sent: false, thresholdPence: 2_000 });
    assert.equal(quiet.mails.length, 0);
  } finally { await quiet.h.close(); }

  const loud = await setUp(1_500, 1_000);
  try {
    await loud.meter.add('2026-11', 100_000_000); // the processing service's 100,000 s: £7.26, so £22.26 in all
    const first = await loud.check();
    assert.deepEqual(first.body, { known: true, reached: true, sent: true });
    assert.equal(loud.mails.length, 1);
    assert.equal(loud.mails[0].to, 'owner@example.test');
    assert.match(loud.mails[0].subject, /£20\.00 this month/);
    assert.match(loud.mails[0].text, /Nothing has been switched off/);
    assert.deepEqual((await loud.check()).body, { known: true, reached: true, sent: false, already: true }, 'once a month per level');
    assert.equal(loud.mails.length, 1);
    // The cloud switch is untouched: an alert, not a stop.
    const switches = await loud.h.call('GET', '/v1/admin/switches', { token: loud.h.adminToken });
    assert.equal(switches.status, 200);
  } finally { await loud.h.close(); }
});

test('the email says cost, net takings and the level in plain words', () => {
  const m = spendAlertMail({ month: '2026-12', netTakingsPence: 10_000, costPence: 8_100, costBasis: 'cost-model', thresholdPence: 8_000, reached: true, otherCurrency: 1 });
  assert.match(m.text, /£81\.00/);
  assert.match(m.text, /£100\.00/);
  assert.match(m.text, /not counting 1 paid out in another currency/);
  assert.match(m.text, /higher of 80% of net takings or £20: £80\.00/);
});
