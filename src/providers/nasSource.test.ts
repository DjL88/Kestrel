import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// A tab's storage, for the page-side code under node.
const memory = (): Storage => {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, String(value)); },
    removeItem: (key: string) => { map.delete(key); },
    clear: () => map.clear(),
    key: () => null,
    get length() { return map.size; },
  } as Storage;
};
(globalThis as { localStorage?: Storage }).localStorage = memory();
(globalThis as { sessionStorage?: Storage }).sessionStorage = memory();

const { connectNas, forgetNas, nasFormProblems, nasList, nasPlace, nasRead, nasReady, nasStat, nasUrl, resetNasForTests } = await import('./nasSource.ts');

type Call = { method: string; url: string; headers: Record<string, string> };
function fakeNas(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const call = { method: init.method ?? 'GET', url, headers: (init.headers ?? {}) as Record<string, string> };
    calls.push(call);
    return answer(call);
  };
  return { calls, fetchImpl };
}

const LIST = '<d:multistatus xmlns:d="DAV:"><d:response><d:href>/photo/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response>'
  + '<d:response><d:href>/photo/a.NEF</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>4</d:getcontentlength><d:getlastmodified>Sun, 30 Nov 2026 10:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response></d:multistatus>';

beforeEach(async () => { await forgetNas(); resetNasForTests(); });

test('the form is checked before anything is sent: https, or plain http only at home, in the office or on Tailscale', () => {
  assert.deepEqual(nasFormProblems({ url: 'nas.local', username: '' }, ''), ['nasErrAddress', 'nasErrUser', 'nasErrPassword']);
  assert.deepEqual(nasFormProblems({ url: 'http://example.com/dav', username: 'me' }, 'p'), ['nasErrInsecure']);
  assert.deepEqual(nasFormProblems({ url: 'http://192.168.1.20:5005/photo', username: 'me' }, 'p'), []);
  assert.deepEqual(nasFormProblems({ url: 'https://nas.example.com/photo', username: 'me' }, 'p'), []);
});

test('connect tries the NAS first and keeps nothing when it refuses; once it answers it lists, stats and reads, read only', async () => {
  const refused = fakeNas(() => new Response('', { status: 401 }));
  assert.deepEqual(await connectNas({ url: 'https://nas.local/photo', username: 'me' }, 'wrong', refused.fetchImpl), ['nasErrLogin']);
  assert.equal(nasPlace(), null);
  assert.equal(nasReady(), false);

  const nas = fakeNas((call) => {
    if (call.method === 'PROPFIND') return new Response(LIST, { status: 207 });
    return call.headers.Range ? new Response(new Uint8Array([1, 2]), { status: 206 }) : new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
  });
  assert.deepEqual(await connectNas({ url: ' https://nas.local/photo ', username: ' me ' }, 'right', nas.fetchImpl), []);
  assert.deepEqual(nasPlace(), { url: 'https://nas.local/photo', username: 'me' });
  assert.equal(nasReady(), true);
  assert.deepEqual((await nasList('/', nas.fetchImpl)).photos.map((photo) => photo.path), ['/a.NEF']);
  assert.deepEqual(await nasStat('/a.NEF', nas.fetchImpl), { size: 4, lastModified: Date.parse('Sun, 30 Nov 2026 10:00:00 GMT'), version: '/a.NEF' });
  assert.deepEqual([...await nasRead('/a.NEF', 2, nas.fetchImpl)], [1, 2]);
  // Only PROPFIND and GET, always with the user's login, never anything that writes.
  assert.ok(nas.calls.every((call) => (call.method === 'PROPFIND' || call.method === 'GET') && call.headers.Authorization === `Basic ${btoa('me:right')}`));
  assert.equal(nas.calls.find((call) => call.method === 'GET')?.url, 'https://nas.local/photo/a.NEF');

  await forgetNas();
  assert.equal(nasPlace(), null);
  assert.equal(nasReady(), false);
});

test('paths are escaped part by part, so a name cannot climb out of the connected folder', () => {
  const place = { url: 'https://nas.local/photo', username: 'me' };
  assert.equal(nasUrl(place, '/Shoots/Puffins Skomer/a#1.NEF'), 'https://nas.local/photo/Shoots/Puffins%20Skomer/a%231.NEF');
  assert.ok(nasUrl(place, '/../../etc/passwd').startsWith('https://nas.local/photo/'));
});
