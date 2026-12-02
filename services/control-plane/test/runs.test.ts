/**
 * Cloud runs for the processing service: reserve (all or nothing, signed ticket), the service's signed usage report,
 * settle (keep the runs for the photos done, give the rest back, once), lazy settling of expired reservations, and the
 * measured seconds in /Admin › Money. Never a service-wide stop: no runs means no ticket, nothing else.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryCloudBalance } from '../src/cloudBalance.ts';
import { MemoryCreditMonths } from '../src/creditAllowance.ts';
import { MemoryProcessingMeter, MemoryRunReservations } from '../src/runLedger.ts';
import { RUN_USAGE_SIGNATURE_HEADER } from '../src/routesRuns.ts';
import { signWebhook } from '../src/crypto.ts';
import { openEnvelope } from '../../../src/core/signedEnvelope.ts';
import { decodeTicketHeader, parseRunTicket, RUN_TICKET_TTL_MS } from '../../../src/core/runTicket.ts';
import { startHarness, type Harness } from './helpers.ts';

const SECRET = 'usage-secret-for-tests';

async function setUp(rules?: unknown) {
  const balance = new MemoryCloudBalance();
  const reservations = new MemoryRunReservations();
  const meter = new MemoryProcessingMeter();
  const h = await startHarness(undefined, undefined, {
    cloudBalance: balance,
    appDeps: { credits: { months: new MemoryCreditMonths(), ...(rules ? { rules } : {}) }, runs: { reservations, meter, usageSecret: SECRET } },
  });
  return { h, balance, reservations, meter };
}
const reserve = (h: Harness, body: Record<string, unknown>, token = h.user.token) => h.call('POST', '/v1/me/runs/reserve', { token, body });
const usage = (h: Harness, reports: unknown[], secret = SECRET) => {
  const raw = JSON.stringify({ reports });
  return h.call('POST', '/v1/cloud/runs/usage', { raw, headers: { 'content-type': 'application/json', [RUN_USAGE_SIGNATURE_HEADER]: signWebhook(raw, secret, Math.floor(h.clock.now / 1000)) } });
};
const runsLeft = async (h: Harness, token = h.user.token) => (await h.call('GET', '/v1/me/runs', { token })).body.month.used as number;

test('reserve: all or nothing, a ticket signed with the control plane key, retried once; the service reports; settle gives the rest back once', async () => {
  const { h, meter } = await setUp();
  try {
    // The harness user is Pro: 1,000 runs this month.
    const r = await reserve(h, { key: 'batch-0001', stage: 'analyse', count: 300 });
    assert.equal(r.status, 200);
    assert.equal(r.body.runs, 300);
    assert.equal(await runsLeft(h), 300, 'charged in full up front');
    const opened = await openEnvelope(r.body.ticket, { [h.app.config.signingKey.keyId]: h.app.config.signingKey.publicKeyBase64 });
    assert.ok('payload' in opened, 'signed with the control plane key');
    const ticket = parseRunTicket((opened as { payload: unknown }).payload, h.clock.now);
    assert.ok(ticket);
    assert.deepEqual([ticket.stage, ticket.count, ticket.runsEach, ticket.expiresMs - ticket.issuedMs], ['analyse', 300, 1, RUN_TICKET_TTL_MS]);
    assert.match(ticket.account, /^[0-9a-f]{64}$/, 'the account only as a one-way hash');
    assert.ok(!JSON.stringify(r.body.ticket).includes(h.user.accountId), 'never the account id');
    assert.deepEqual(decodeTicketHeader(r.body.header), r.body.ticket, 'the header carries the same envelope');

    // A retry with the same key is not charged twice.
    assert.equal((await reserve(h, { key: 'batch-0001', stage: 'analyse', count: 300 })).status, 200);
    assert.equal(await runsLeft(h), 300);

    // The service did 120 photos in 45 s of its own time, in two reports; a wrong signature is refused.
    assert.equal((await usage(h, [{ key: 'batch-0001', photos: 100, serviceMs: 40_000 }], 'wrong')).status, 401);
    const u = await usage(h, [{ key: 'batch-0001', photos: 100, serviceMs: 40_000 }, { key: 'batch-0001', photos: 20, serviceMs: 5_000 }, { key: 'unknown-key', photos: 1, serviceMs: 1 }]);
    assert.deepEqual(u.body, { applied: 2, skipped: 1 });
    assert.equal(await meter.serviceMs('2026-11'), 45_000);

    const s = await h.call('POST', '/v1/me/runs/settle', { token: h.user.token, body: { key: 'batch-0001' } });
    assert.deepEqual(s.body, { key: 'batch-0001', photos: 120, keptRuns: 120, returnedRuns: 180 });
    assert.equal(await runsLeft(h), 120, 'only the photos done are paid for');
    // Settling again changes nothing; reports after settling are skipped; the key cannot be reused.
    assert.equal((await h.call('POST', '/v1/me/runs/settle', { token: h.user.token, body: { key: 'batch-0001' } })).body.keptRuns, 120);
    assert.equal(await runsLeft(h), 120);
    assert.deepEqual((await usage(h, [{ key: 'batch-0001', photos: 50, serviceMs: 9 }])).body, { applied: 0, skipped: 1 });
    assert.equal((await reserve(h, { key: 'batch-0001', stage: 'analyse', count: 1 })).status, 409);
  } finally { await h.close(); }
});

test('no runs, no ticket: the app does the work on the device; saves stay off until the owner switches them on', async () => {
  const { h } = await setUp();
  try {
    const big = await reserve(h, { key: 'batch-big1', stage: 'preview', count: 300 }); // 5 runs each = 1,500 > 1,000
    assert.equal(big.status, 402);
    assert.equal(big.body.error.code, 'NOT_ENOUGH_RUNS');
    assert.equal(await runsLeft(h), 0, 'nothing taken');
    const save = await reserve(h, { key: 'batch-save', stage: 'save', count: 1, megapixels: 45 });
    assert.equal(save.status, 403);
    assert.equal(save.body.error.code, 'CLOUD_SAVES_OFF');
    assert.equal((await h.call('POST', '/v1/me/runs/reserve', { body: { key: 'batch-anon', stage: 'analyse', count: 1 } })).status, 401);
    // Someone else's key is not theirs to settle.
    assert.equal((await reserve(h, { key: 'batch-mine', stage: 'analyse', count: 1 })).status, 200);
    const id = await h.app.createAccount('other@example.test', 'other-password-123', 'user');
    const other = (await h.app.issueSession(id, 'user')).accessToken;
    assert.equal((await h.call('POST', '/v1/me/runs/settle', { token: other, body: { key: 'batch-mine' } })).status, 404);
    assert.equal((await reserve(h, { key: 'batch-mine', stage: 'analyse', count: 1 }, other)).status, 409);
  } finally { await h.close(); }
  const saves = await setUp({ cloudExports: true });
  try {
    const r = await reserve(saves.h, { key: 'batch-save', stage: 'save', count: 2, megapixels: 45 });
    assert.equal(r.status, 200);
    assert.equal(r.body.runsEach, 5);
  } finally { await saves.h.close(); }
});

test('an expired reservation is settled on the next reserve: unused runs come back by themselves', async () => {
  const { h } = await setUp();
  try {
    assert.equal((await reserve(h, { key: 'batch-old1', stage: 'analyse', count: 900 })).status, 200);
    await usage(h, [{ key: 'batch-old1', photos: 10, serviceMs: 3_000 }]);
    assert.equal((await reserve(h, { key: 'batch-new1', stage: 'analyse', count: 200 })).status, 402, '900 are still held');
    h.clock.now += RUN_TICKET_TTL_MS + 1;
    const fresh = (await h.app.issueSession(h.user.accountId, 'user')).accessToken; // sessions last 15 minutes
    const r = await reserve(h, { key: 'batch-new2', stage: 'analyse', count: 200 }, fresh);
    assert.equal(r.status, 200, 'the old one is settled first: 10 kept, 890 back');
    assert.equal(await runsLeft(h, fresh), 210);
  } finally { await h.close(); }
});

test('/Admin › Money adds the processing service\'s measured seconds to the cost model', async () => {
  const { h, meter } = await setUp();
  try {
    await meter.add('2026-11', 1_000_000); // 1,000 s at 0.0000726 pounds a second = 7.26p, rounded up to 8p
    const r = await h.call('GET', '/v1/admin/accounts?month=2026-11', { token: h.adminToken });
    assert.equal(r.body.costModel.processingPence, 8);
    const o = await h.call('GET', '/v1/admin/overview', { token: h.adminToken });
    assert.equal(o.status, 200);
  } finally { await h.close(); }
  const off = await startHarness();
  try {
    assert.equal((await off.call('POST', '/v1/me/runs/reserve', { token: off.user.token, body: { key: 'batch-0001', stage: 'analyse', count: 1 } })).body.error.code, 'RUNS_NOT_CONFIGURED');
  } finally { await off.close(); }
});
