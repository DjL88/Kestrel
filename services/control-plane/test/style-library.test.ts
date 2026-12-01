import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStyleLibrary, styleLibrarySubjectFor, LIBRARY_AREA_LIMITS, LIBRARY_DELTA_LIMITS, LIBRARY_GENRES } from '../src/styleLibrary.ts';
import { FirestoreStyleLibrary } from '../src/styleLibraryFirestore.ts';
import { STYLE_DELTA_LIMITS, STYLE_GENRES } from '../../../src/core/styles.ts';
import { STYLE_AREA_LIMITS } from '../../../src/core/styleAreas.ts';
import { startHarness } from './helpers.ts';
import { MemoryFirestore } from './memoryFirestore.ts';

const style = { name: 'Quiet evening', genres: ['landscape'], delta: { exposure: 0.3, contrast: -0.2 }, areas: [{ area: 'sky', edit: { exposure: -0.3 } }] };

async function harness() {
  const library = new MemoryStyleLibrary();
  const h = await startHarness(undefined, undefined, { appDeps: { styleLibrary: library } });
  return { h, library };
}

test('the server checks the same limits and genres as the app', () => {
  assert.deepEqual(LIBRARY_DELTA_LIMITS, STYLE_DELTA_LIMITS);
  assert.deepEqual(LIBRARY_AREA_LIMITS, STYLE_AREA_LIMITS);
  assert.deepEqual([...LIBRARY_GENRES].sort(), [...STYLE_GENRES].sort());
});

test('off by default: no store means the list says not available and sharing answers 503', async () => {
  const h = await startHarness();
  try {
    const list = await h.call('GET', '/v1/styles/library');
    assert.equal(list.status, 200);
    assert.deepEqual(list.body, { available: false, styles: [] });
    const share = await h.call('POST', '/v1/styles/library', { token: h.user.token, body: { consent: true, style } });
    assert.equal(share.status, 503);
    assert.equal(share.body.error.code, 'STYLE_LIBRARY_NOT_CONFIGURED');
  } finally { await h.close(); }
});

test('sharing needs a sign-in and consent in the request; only numbers and fixed words are accepted', async () => {
  const { h, library } = await harness();
  try {
    assert.equal((await h.call('POST', '/v1/styles/library', { body: { consent: true, style } })).status, 401);
    for (const body of [
      { style },
      { consent: false, style },
      { consent: true, style: { ...style, photo: 'QUJD' } },
      { consent: true, style: { ...style, camera: 'Nikon Z 8' } },
      { consent: true, style: { ...style, delta: { exposure: 3 } } },
      { consent: true, style: { ...style, delta: { masks: 1 } } },
      { consent: true, style: { ...style, genres: ['my-kids'] } },
      { consent: true, style: { ...style, name: '<script>' } },
      { consent: true, style: { ...style, areas: [{ area: 'face', edit: { exposure: 0.1 } }] } },
      { consent: true, style, accountName: 'Dave' },
    ]) {
      const r = await h.call('POST', '/v1/styles/library', { token: h.user.token, body });
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    assert.deepEqual(await library.byStatus('pending', 10), []);
  } finally { await h.close(); }
});

test('a shared style waits for review; once approved everyone sees it without who shared it; the sharer can withdraw it', async () => {
  const { h, library } = await harness();
  try {
    const shared = await h.call('POST', '/v1/styles/library', { token: h.user.token, body: { consent: true, style } });
    assert.equal(shared.status, 200);
    assert.match(shared.body.id, /^[a-f0-9]{24}$/);
    assert.equal(shared.body.status, 'pending');
    const stored = await library.get(shared.body.id);
    assert.equal(stored?.subject, styleLibrarySubjectFor(h.user.accountId), 'kept under a pseudonym');
    assert.notEqual(stored?.subject, h.user.accountId);

    assert.deepEqual((await h.call('GET', '/v1/styles/library')).body.styles, [], 'nothing listed before review');
    assert.equal((await h.call('GET', '/v1/admin/styles/library', { token: h.user.token })).status, 403);
    const queue = await h.call('GET', '/v1/admin/styles/library', { token: h.adminToken });
    assert.deepEqual(queue.body.pending.map((p: { id: string }) => p.id), [shared.body.id]);
    assert.equal((await h.call('POST', '/v1/admin/styles/library/review', { token: h.adminToken, body: { id: shared.body.id, approve: true } })).status, 200);

    const list = await h.call('GET', '/v1/styles/library');
    assert.equal(list.body.available, true);
    assert.equal(list.body.styles.length, 1);
    assert.equal(list.body.styles[0].name, 'Quiet evening');
    assert.doesNotMatch(JSON.stringify(list.body), new RegExp(`${stored!.subject}|${h.user.accountId}|subject`));

    const mine = await h.call('GET', '/v1/me/styles/library', { token: h.user.token });
    assert.deepEqual(mine.body.styles.map((s: { status: string }) => s.status), ['approved']);
    assert.equal((await h.call('POST', '/v1/me/styles/library/withdraw', { token: h.adminToken, body: { id: shared.body.id } })).status, 404, 'only the sharer can withdraw');
    assert.equal((await h.call('POST', '/v1/me/styles/library/withdraw', { token: h.user.token, body: { id: shared.body.id } })).status, 200);
    assert.deepEqual((await h.call('GET', '/v1/styles/library')).body.styles, []);
    assert.equal(await library.get(shared.body.id), null, 'withdrawn means deleted');
  } finally { await h.close(); }
});

test('the Firestore store keeps, lists, reviews and removes by pseudonym', async () => {
  const library = new FirestoreStyleLibrary(new MemoryFirestore());
  const entry = (id: string, subject: string) => ({ id, subject, status: 'pending' as const, sharedDay: '2026-12-01', style: { name: 'A', genres: [], delta: { exposure: 0.1 } } });
  await library.add(entry('a'.repeat(24), 's1'));
  await library.add(entry('b'.repeat(24), 's1'));
  await library.add(entry('c'.repeat(24), 's2'));
  assert.equal((await library.bySubject('s1')).length, 2);
  assert.equal(await library.review('a'.repeat(24), 'approved', '2026-12-02'), true);
  assert.deepEqual((await library.byStatus('approved', 10)).map((e) => e.id), ['a'.repeat(24)]);
  assert.equal(await library.remove('s2', 'a'.repeat(24)), false, 'not theirs');
  assert.equal(await library.removeAll('s1'), 2);
  assert.deepEqual((await library.bySubject('s1')), []);
  assert.equal((await library.bySubject('s2')).length, 1);
});
