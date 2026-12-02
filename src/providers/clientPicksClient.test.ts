import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientPicksStanding, closeLink, PicksError, sendToClient, type PicksTransport } from './clientPicksClient.ts';

function server(answer: (method: string, path: string, body: unknown) => { status: number; body?: unknown }, token: string | null = 'session') {
  const calls: string[] = [];
  const transport: PicksTransport = {
    session: async () => token,
    request: async (method, path, _token, body) => { calls.push(`${method} ${path}`); const a = answer(method, path, body); return { status: a.status, body: a.body ?? null }; },
  };
  return { transport, calls };
}
const jpeg = (n: number) => new Blob([new Uint8Array(n).fill(7)], { type: 'image/jpeg' });

test('where it stands: hidden when switched off or signed out, Pro needed, ready', async () => {
  assert.equal(await clientPicksStanding(server(() => ({ status: 200, body: { available: false, pro: false } })).transport, true), 'hidden');
  assert.equal(await clientPicksStanding(server(() => ({ status: 200, body: { available: true, pro: false } })).transport, true), 'notPro');
  assert.equal(await clientPicksStanding(server(() => ({ status: 200, body: { available: true, pro: true } })).transport, true), 'ready');
  assert.equal(await clientPicksStanding(server(() => ({ status: 200 }), null).transport, true), 'hidden');
  assert.equal(await clientPicksStanding(server(() => ({ status: 200 })).transport, false), 'offline');
});

test('sending: the link first, then each photo\'s filmstrip picture and preview, each marked sent; a failed one is said and skipped', async () => {
  const puts: number[] = [];
  const { transport, calls } = server((method, path, body) => {
    if (path === '/v1/me/galleries') {
      assert.deepEqual(body, { name: 'Skomer', photoIds: ['a'.repeat(64), 'b'.repeat(64)], days: 30, allowFavourites: true, allowApproval: true });
      return { status: 200, body: { galleryId: 'g1', linkToken: 'secret', expiresAtMs: 99 } };
    }
    if (path.endsWith('/upload-url')) return { status: 200, body: { uploadUrl: `https://upload.example/${path}` } };
    if (path.endsWith('/commit')) return { status: 200 };
    return { status: 400 };
  });
  const progress: number[] = [];
  const sent = await sendToClient({ name: 'Skomer', days: 30, allowFavourites: true, allowApproval: true },
    [{ id: 'a'.repeat(64), preview: jpeg(10), thumb: jpeg(3) }, { id: 'b'.repeat(64), preview: jpeg(11), thumb: null }],
    ['a'.repeat(64), 'b'.repeat(64)], (done) => progress.push(done), transport,
    async (url, blob) => { puts.push(blob.size); return !url.includes('b'.repeat(64)); });
  assert.deepEqual([sent.galleryId, sent.linkToken, sent.published, sent.failed], ['g1', 'secret', 1, ['b'.repeat(64)]]);
  assert.deepEqual(puts, [3, 10, 11]);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(calls.filter((c) => c.endsWith('/commit')).length, 1);
});

test('refusals come back in words the sheet uses: not Pro, switched off, storage full', async () => {
  for (const [status, reason] of [[403, 'notPro'], [503, 'off'], [401, 'signedOut']] as const) {
    await assert.rejects(sendToClient({ name: 'x', days: 7, allowFavourites: true, allowApproval: false }, [], ['a'.repeat(64)], () => undefined,
      server(() => ({ status })).transport), (error: unknown) => error instanceof PicksError && error.reason === reason);
  }
  const full = server((_m, path) => (path === '/v1/me/galleries' ? { status: 200, body: { galleryId: 'g', linkToken: 't', expiresAtMs: 1 } } : { status: 402 }));
  await assert.rejects(sendToClient({ name: 'x', days: 7, allowFavourites: true, allowApproval: false }, [{ id: 'a'.repeat(64), preview: jpeg(5), thumb: null }], ['a'.repeat(64)], () => undefined, full.transport, async () => true),
    (error: unknown) => error instanceof PicksError && error.reason === 'storage');
});

test('closing a link asks the server to revoke it', async () => {
  const { transport, calls } = server(() => ({ status: 200 }));
  assert.equal(await closeLink('g/1', transport), true);
  assert.deepEqual(calls, ['POST /v1/me/galleries/g%2F1/revoke']);
});

test('feedback: only for the links asked about, after one list call; links the server no longer knows come back as gone; offline asks nothing', async () => {
  const { clientFeedback } = await import('./clientPicksClient.ts');
  const { transport, calls } = server((_m, path) => {
    if (path === '/v1/me/galleries') return { status: 200, body: { galleries: [{ galleryId: 'g1', photoIds: ['a'.repeat(64)] }, { galleryId: 'other', photoIds: [] }] } };
    if (path === '/v1/me/galleries/g1/feedback') return { status: 200, body: { events: [{ visitor: 'v', photoId: 'a'.repeat(64), kind: 'favourite', text: null, atMs: 1 }] } };
    return { status: 404 };
  });
  const answer = await clientFeedback(['g1', 'closed'], transport, true);
  assert.deepEqual(answer!.gone, ['closed']);
  assert.deepEqual(answer!.links.map((l) => [l.galleryId, l.photoIds.length, l.events.length]), [['g1', 1, 1]]);
  assert.deepEqual(calls, ['GET /v1/me/galleries', 'GET /v1/me/galleries/g1/feedback']);
  assert.equal(await clientFeedback([], transport, true), null);
  assert.equal(await clientFeedback(['g1'], transport, false), null);
});
