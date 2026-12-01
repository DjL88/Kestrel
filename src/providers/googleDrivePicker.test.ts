import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickerFragment, pickerPageUrl, readWebAnswer } from './googleDrivePicker.ts';

test('the picker page sits beside the web build; the desktop app uses the public site over https only', () => {
  assert.equal(pickerPageUrl({ desktop: false, origin: 'https://inflight.studio', base: '/V2Proto/' }), 'https://inflight.studio/V2Proto/drive-picker.html');
  assert.equal(pickerPageUrl({ desktop: false, origin: 'http://localhost:3000', base: '/' }), 'http://localhost:3000/drive-picker.html');
  assert.equal(pickerPageUrl({ desktop: true, origin: 'http://tauri.localhost', base: '/', site: 'https://inflight.studio/' }), 'https://inflight.studio/drive-picker.html');
  assert.equal(pickerPageUrl({ desktop: true, origin: 'http://tauri.localhost', base: '/', site: 'http://insecure.example' }), null);
  assert.equal(pickerPageUrl({ desktop: true, origin: '', base: '/' }), null);
  assert.equal(pickerPageUrl({ desktop: true, origin: '', base: '/', override: 'https://preview.example/drive-picker.html' }), 'https://preview.example/drive-picker.html');
});

test('the request travels in the fragment (never to a server), with public settings only', () => {
  const fragment = pickerFragment({ mode: 'desktop', state: 'abc', settings: { clientId: 'cid', key: 'k', appId: '123' }, back: 'http://localhost:53682/oauth-callback' });
  assert.ok(fragment.startsWith('#'));
  const p = new URLSearchParams(fragment.slice(1));
  assert.deepEqual(Object.fromEntries(p), { mode: 'desktop', state: 'abc', client: 'cid', key: 'k', app: '123', back: 'http://localhost:53682/oauth-callback' });
});

test('the web answer is taken only for this request; a token is held for an hour at most; cancel says so', () => {
  const now = 1_000;
  assert.equal(readWebAnswer({ kestrelDrivePicker: true, state: 'other', docs: [] }, 'mine', now), null);
  assert.equal(readWebAnswer({ state: 'mine' }, 'mine', now), null);
  assert.equal(readWebAnswer({ kestrelDrivePicker: true, state: 'mine', cancelled: true }, 'mine', now), 'cancelled');
  const answer = readWebAnswer({ kestrelDrivePicker: true, state: 'mine', accessToken: 't', expiresIn: 99_999,
    docs: [{ id: '1AbCdEfGhIjK', name: 'a.NEF', sizeBytes: 5, lastEditedUtc: 7 }, { id: '2AbCdEfGhIjK', name: 'readme.md' }] }, 'mine', now);
  assert.ok(answer && answer !== 'cancelled');
  assert.deepEqual(answer.token, { accessToken: 't', expiresAt: now + 3_600_000 });
  assert.deepEqual(answer.photos, [{ id: '1AbCdEfGhIjK', name: 'a.NEF', size: 5, lastModified: 7 }]);
});
