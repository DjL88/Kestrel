import test from 'node:test';
import assert from 'node:assert/strict';

// A browser-like window with its own storage, before the module reads it.
const items = new Map<string, string>();
const events: string[] = [];
(globalThis as unknown as { window: unknown }).window = {
  localStorage: { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v); }, removeItem: (k: string) => { items.delete(k); } },
  dispatchEvent: (event: Event) => { events.push(event.type); return true; },
  addEventListener: () => {},
};

const { checkSharedNames, keptNameList, nameListUrl, rememberSeenNames, seenNames, SHARED_NAMES_REFRESH_MS } = await import('./sharedNameList.ts');

const URL_ = 'https://firestore.googleapis.com/v1/projects/demo/databases/(default)/documents/nameLists/shared';
const doc = (version: number, shown: string) => ({
  fields: {
    schema: { integerValue: '1' }, version: { integerValue: String(version) }, updatedAt: { timestampValue: '2026-12-01T00:00:00Z' },
    names: { arrayValue: { values: [{ mapValue: { fields: { kind: { stringValue: 'camera' }, file: { stringValue: 'NIKON Z 5_2' }, shown: { stringValue: shown } } } }] } },
  },
});

function fakeFetch(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('only an https address (or a local test one) is used; none means no request at all', async () => {
  assert.equal(nameListUrl(undefined), null);
  assert.equal(nameListUrl('http://example.com/list'), null);
  assert.equal(nameListUrl('not a url'), null);
  assert.equal(nameListUrl(URL_), URL_.replace('(default)', '(default)'));
  assert.equal(nameListUrl('http://127.0.0.1:9000/list'), 'http://127.0.0.1:9000/list');
  const { fn, calls } = fakeFetch(doc(1, 'x'));
  assert.equal(await checkSharedNames({ url: null, fetch: fn }), 'not-set-up');
  assert.equal(await checkSharedNames({ url: URL_, fetch: fn, online: () => false }), 'offline');
  assert.equal(calls.length, 0);
});

test('the download is a plain GET that sends nothing about the person, kept only when newer, at most once a day', async () => {
  items.clear();
  let now = 1_000_000;
  const first = fakeFetch(doc(2, 'Nikon Z5ii'));
  assert.equal(await checkSharedNames({ url: URL_, fetch: first.fn, online: () => true, clock: () => now }), 'updated');
  assert.equal(first.calls.length, 1);
  const init = first.calls[0].init!;
  assert.equal(init.method, 'GET');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.referrerPolicy, 'no-referrer');
  assert.equal(init.body, undefined, 'no body');
  assert.equal(first.calls[0].url, URL_, 'no query added');
  assert.equal(keptNameList()?.names[0].shown, 'Nikon Z5ii');
  assert.ok(events.includes('inflight:shared-names'));

  // Within a day: no request unless asked.
  const again = fakeFetch(doc(3, 'later'));
  assert.equal(await checkSharedNames({ url: URL_, fetch: again.fn, online: () => true, clock: () => now + 1000 }), 'same');
  assert.equal(again.calls.length, 0);

  // An older list (asked now) never replaces the kept one.
  const older = fakeFetch(doc(1, 'Older'));
  assert.equal(await checkSharedNames({ url: URL_, fetch: older.fn, online: () => true, clock: () => now, now: true }), 'same');
  assert.equal(keptNameList()?.version, 2);

  // A day later, a newer list replaces it.
  now += SHARED_NAMES_REFRESH_MS + 1;
  assert.equal(await checkSharedNames({ url: URL_, fetch: again.fn, online: () => true, clock: () => now }), 'updated');
  assert.equal(keptNameList()?.names[0].shown, 'later');

  // A failure keeps the last list.
  const broken = fakeFetch({ error: 'nope' }, 500);
  assert.equal(await checkSharedNames({ url: URL_, fetch: broken.fn, online: () => true, clock: () => now, now: true }), 'failed');
  const junk = fakeFetch({ fields: { schema: { integerValue: '9' } } });
  assert.equal(await checkSharedNames({ url: URL_, fetch: junk.fn, online: () => true, clock: () => now, now: true }), 'failed');
  assert.equal(keptNameList()?.version, 3);
});

test('names seen in photos stay on this device', () => {
  items.clear();
  assert.equal(rememberSeenNames([{ kind: 'camera', file: 'NIKON Z 5_2' }]), true);
  assert.equal(rememberSeenNames([{ kind: 'camera', file: 'nikon z 5_2' }]), false);
  assert.deepEqual(seenNames(), [{ kind: 'camera', file: 'NIKON Z 5_2' }]);
});
