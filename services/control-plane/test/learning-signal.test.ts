import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryLearningSink } from '../src/learningSignal.ts';
import { sha256Hex } from '../src/crypto.ts';
import { startHarness } from './helpers.ts';

const signal = { source: 'gemini' as const, capability: 'exposure' as const, action: 'edited' as const, candidateRank: 2, proposal: { exposure: 0.3, shadows: 0.5 }, final: { exposure: 0.2, shadows: 0.5 }, appVersion: '26.11.2' };

async function harness() {
  const sink = new MemoryLearningSink();
  const h = await startHarness(undefined, undefined, { learning: sink });
  return { h, sink };
}

test('legacy intake cannot accept records without a project/photo scope, even if account opted in', async () => {
  const { h, sink } = await harness();
  try {
    assert.equal((await h.call('GET', '/v1/me/learning-consent', { token: h.user.token })).body.learningConsent, false);
    assert.equal((await h.call('POST', '/v1/learning/signals', { body: signal })).status, 401);
    for (const consent of [false, true]) {
      if (consent) {
        assert.equal((await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: true } })).status, 200);
      }
      const r = await h.call('POST', '/v1/learning/signals', { token: h.user.token, body: signal });
      assert.equal(r.status, 410);
      assert.equal(r.body.error.code, 'LEARNING_SCOPE_REQUIRED');
      assert.equal(sink.count(), 0);
    }
  } finally { await h.close(); }
});

test('inventing project/photo fields cannot bypass the old payload schema', async () => {
  const { h, sink } = await harness();
  try {
    await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: true } });
    for (const body of [
      { ...signal, projectId: 'wildlife', photoId: 'bird' },
      { ...signal, image: 'QUJD' },
      { ...signal, note: 'my kids at school' },
      { ...signal, proposal: { 'a b': 1 } },
      { ...signal, proposal: { exposure: 'x' } },
      { ...signal, candidateRank: 9 },
    ]) {
      const r = await h.call('POST', '/v1/learning/signals', { token: h.user.token, body });
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 80));
    }
    assert.equal(sink.count(), 0);
  } finally { await h.close(); }
});

test('withdrawal still deletes prior legacy records without deleting another account', async () => {
  const { h, sink } = await harness();
  try {
    const otherId = await h.app.createAccount('o@example.test', 'other-password-123', 'user');
    const otherToken = (await h.app.issueSession(otherId, 'user')).accessToken;
    for (const [id, token] of [[h.user.accountId, h.user.token], [otherId, otherToken]] as const) {
      const consent = await h.call('POST', '/v1/me/learning-consent', { token, body: { consent: true } });
      assert.equal(consent.status, 200);
      // Simulate records created by an older server before the unscoped endpoint was retired.
      await sink.append({ ...signal, subject: sha256Hex(`learning:${id}`), receivedDay: '2026-11-23' });
    }
    assert.equal(sink.count(), 2);
    const withdrawal = await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: false } });
    assert.equal(withdrawal.status, 200);
    assert.equal(withdrawal.body.learningConsent, false);
    assert.equal(withdrawal.body.deleted, 1);
    assert.equal(sink.count(), 1);
    assert.equal((await h.call('POST', '/v1/learning/signals', { token: otherToken, body: signal })).status, 410);
  } finally { await h.close(); }
});

test('learning feature unconfigured: new opt-in is unavailable and legacy intake cannot write', async () => {
  const h = await startHarness();
  try {
    assert.equal((await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: true } })).status, 503);
    const response = await h.call('POST', '/v1/learning/signals', { token: h.user.token, body: signal });
    assert.equal(response.status, 410);
  } finally { await h.close(); }
});

// ---- Auto-edit learning (V3): strict schema, consent first, latest wins, withdrawal deletes.
const autoRecord = (over: Record<string, unknown> = {}) => ({
  ref: '0123456789abcdef', action: 'edited', proposal: { exposure: 0.4, warmth: 0.1 }, final: { exposure: 0.7, warmth: 0.05 }, tuning: null,
  camera: { make: 'Nikon', model: 'Z 8' }, lens: 'NIKKOR Z 400mm f/4.5 VR S', iso: 3200, shutter: 'faster-1/2000', subjectKind: 'bird', scene: 'seascape', backdrop: 'other',
  strength: 1, appVersion: '26.12.0', ...over,
});

test('auto-edit records: refused before consent, stored after, latest version wins, withdrawal deletes them', async () => {
  const { h, sink } = await harness();
  try {
    assert.equal((await h.call('POST', '/v1/learning/auto-edit', { body: { records: [autoRecord()] } })).status, 401);
    const before = await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [autoRecord()] } });
    assert.equal(before.status, 403);
    assert.equal(before.body.error.code, 'LEARNING_NO_CONSENT');
    assert.equal(sink.count(), 0);
    assert.equal((await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: true } })).status, 200);
    const ok = await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [autoRecord(), autoRecord({ ref: 'fedcba9876543210', action: 'accepted' })] } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.stored, 2);
    await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [autoRecord({ final: { exposure: 0.9 } })] } });
    const all = sink.all();
    assert.equal(all.length, 2, 'the newer version of a record replaced the older one');
    const latest = all.find((r) => r.ref === '0123456789abcdef')!;
    assert.deepEqual(latest.final, { exposure: 0.9 });
    assert.equal(latest.capability, 'auto-edit');
    assert.equal(latest.source, 'on-device');
    assert.deepEqual(latest.context?.camera, { make: 'Nikon', model: 'Z 8' });
    assert.equal(latest.context?.backdrop, 'other');
    const older = autoRecord({ ref: 'aaaaaaaaaaaaaaaa' }) as Record<string, unknown>;
    delete older.backdrop;
    assert.equal((await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [older] } })).status, 200);
    assert.equal(sink.all().find((r) => r.ref === 'aaaaaaaaaaaaaaaa')?.context?.backdrop, 'unknown');
    assert.match(latest.receivedDay, /^\d{4}-\d{2}-\d{2}$/);
    assert.notEqual(latest.subject, h.user.accountId);
    const withdrawal = await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: false } });
    assert.equal(withdrawal.body.deleted, 3);
    assert.equal(sink.count(), 0);
  } finally { await h.close(); }
});

test('auto-edit records: anything outside the allowlist is refused whole', async () => {
  const { h, sink } = await harness();
  try {
    await h.call('POST', '/v1/me/learning-consent', { token: h.user.token, body: { consent: true } });
    const bad: Record<string, unknown>[] = [
      autoRecord({ fileName: 'DSC_0001.NEF' }),
      autoRecord({ gps: [51.5, -0.1] }),
      autoRecord({ subjectKind: 'Atlantic puffin' }),
      autoRecord({ camera: { make: 'Nikon', model: 'Z 8', serial: '3012345' } }),
      autoRecord({ camera: { make: 'Nikon', model: 'Z 8 <img src=x>' } }),
      autoRecord({ lens: 'a'.repeat(61) }),
      autoRecord({ iso: 1000 }),
      autoRecord({ shutter: '1/250' }),
      autoRecord({ backdrop: 'in-flight' }),
      autoRecord({ proposal: { exposure: 9 } }),
      autoRecord({ final: { clarity: 0.2 } }),
      autoRecord({ strength: 1.5 }),
      autoRecord({ ref: 'DSC_0001' }),
      autoRecord({ day: '2026-11-30T10:11:12Z' }),
      autoRecord({ note: 'my garden' }),
    ];
    for (const record of bad) {
      const r = await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [record] } });
      assert.equal(r.status, 400, JSON.stringify(record));
    }
    assert.equal((await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [] } })).status, 400);
    assert.equal((await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: Array.from({ length: 51 }, () => autoRecord()) } })).status, 400);
    assert.equal(sink.count(), 0);
  } finally { await h.close(); }
});

test('auto-edit records: an unconfigured server answers LEARNING_NOT_CONFIGURED', async () => {
  const h = await startHarness();
  try {
    const r = await h.call('POST', '/v1/learning/auto-edit', { token: h.user.token, body: { records: [autoRecord()] } });
    assert.equal(r.status, 503);
    assert.equal(r.body.error.code, 'LEARNING_NOT_CONFIGURED');
  } finally { await h.close(); }
});

test('learning status: available only when storage is wired and the switch is on; no account needed', async () => {
  const off = await startHarness();
  try {
    const r = await off.call('GET', '/v1/learning/status');
    assert.equal(r.status, 200);
    assert.equal(r.body.available, false);
  } finally { await off.close(); }
  const { h } = await harness();
  try {
    const r = await h.call('GET', '/v1/learning/status');
    assert.equal(r.status, 200);
    assert.equal(r.body.available, true);
  } finally { await h.close(); }
});
