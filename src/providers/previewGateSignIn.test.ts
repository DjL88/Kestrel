import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '../core/cloudInterfaces';
import type { ProviderResult } from './accountSignIn';
import { PREVIEW_HAND_OFF, parseGateIdentity, signInFromPreviewGate, signOutOfPreview, takeGateIdentity, underPreviewGate, type GateDeps } from './previewGateSignIn';

const TOKEN = 'aaa.bbb.ccc';
const session = (email: string): Session => ({ accountId: 'uid', provider: 'google', email, expiresAtMs: 1 });
const signedIn = (email: string): ProviderResult => ({ kind: 'signed-in', session: session(email), licence: { outcome: 'free', linked: null, attached: null } });

function deps(over: Partial<GateDeps> = {}) {
  const calls: string[] = [];
  const d: GateDeps = {
    underGate: () => true,
    configured: () => true,
    current: async () => null,
    take: async () => { calls.push('take'); return { email: 'owner@example.test', credential: TOKEN }; },
    signInWithIdToken: async (token) => { calls.push(`signIn:${token === TOKEN}`); return signedIn('Owner@Example.test'); },
    signOut: async () => { calls.push('signOut'); },
    ...over,
  };
  return { d, calls };
}

test('only the preview pages in a browser count as under the gate', () => {
  assert.equal(underPreviewGate('/V2Proto', false), true);
  assert.equal(underPreviewGate('/V2Proto/', false), true);
  assert.equal(underPreviewGate('/V2Proto/v3', false), true);
  assert.equal(underPreviewGate('/V2Proto/v3', true), false, 'never in the desktop or phone apps');
  for (const path of ['/', '/v3.html', '/V2Protox', '/app/V2Proto/', '/v2proto/']) assert.equal(underPreviewGate(path, false), false, path);
});

test("the gate's answer is checked; a malformed credential is dropped, never used", () => {
  assert.deepEqual(parseGateIdentity({ email: ' Owner@Example.test ', credential: TOKEN }), { email: 'owner@example.test', credential: TOKEN });
  assert.deepEqual(parseGateIdentity({ email: 'owner@example.test', credential: null }), { email: 'owner@example.test', credential: null });
  assert.deepEqual(parseGateIdentity({ email: 'owner@example.test', credential: 'not a jwt <script>' }), { email: 'owner@example.test', credential: null });
  assert.equal(parseGateIdentity({ credential: TOKEN }), null);
  assert.equal(parseGateIdentity('nope'), null);
  assert.equal(parseGateIdentity(null), null);
});

test('asks the gate with a same-origin POST; the token is never in the URL', async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ email: 'owner@example.test', credential: TOKEN }), { status: 200 });
  }) as unknown as typeof fetch;
  assert.deepEqual(await takeGateIdentity(fake), { email: 'owner@example.test', credential: TOKEN });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, PREVIEW_HAND_OFF);
  assert.equal(seen[0].init?.method, 'POST');
  assert.equal(seen[0].init?.credentials, 'same-origin');
  assert.ok(!seen[0].url.includes(TOKEN));
  const refused = (async () => new Response('Sign in required', { status: 401 })) as unknown as typeof fetch;
  assert.equal(await takeGateIdentity(refused), null);
  const offline = (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch;
  assert.equal(await takeGateIdentity(offline), null);
});

test("signs in once with the gate's credential, through Google's usual steps", async () => {
  const { d, calls } = deps();
  const result = await signInFromPreviewGate(d);
  assert.equal(result.kind, 'signed-in');
  assert.deepEqual(calls, ['take', 'signIn:true']);
});

test('outside the preview, or with no sign-in in the build, the gate is never asked', async () => {
  for (const over of [{ underGate: () => false }, { configured: () => false }]) {
    const { d, calls } = deps(over);
    assert.deepEqual(await signInFromPreviewGate(d), { kind: 'not-here' });
    assert.deepEqual(calls, []);
  }
});

test('already signed in: as the same account nothing happens; as another account it is left exactly as it was', async () => {
  const same = deps({ current: async () => session('OWNER@example.test') });
  assert.deepEqual(await signInFromPreviewGate(same.d), { kind: 'already', email: 'owner@example.test' });
  assert.deepEqual(same.calls, ['take']);
  const other = deps({ current: async () => session('someone@else.test') });
  assert.deepEqual(await signInFromPreviewGate(other.d), { kind: 'other-account', email: 'owner@example.test' });
  assert.deepEqual(other.calls, ['take'], 'never signed out or switched silently');
});

test('no credential left (taken, expired, older gate session): offer "Continue as" the gate\'s account', async () => {
  const { d, calls } = deps({ take: async () => ({ email: 'owner@example.test', credential: null }) });
  assert.deepEqual(await signInFromPreviewGate(d), { kind: 'offer', email: 'owner@example.test' });
  assert.deepEqual(calls, []);
});

test("Firebase refuses the gate's client (owner setting not made yet): offer instead, no error", async () => {
  const { d } = deps({ signInWithIdToken: async () => { throw new Error('auth/invalid-credential'); } });
  assert.deepEqual(await signInFromPreviewGate(d), { kind: 'offer', email: 'owner@example.test' });
  const linking = deps({ signInWithIdToken: async () => ({ kind: 'linking', problem: 'use-existing-method' } as ProviderResult) });
  assert.deepEqual(await signInFromPreviewGate(linking.d), { kind: 'offer', email: 'owner@example.test' });
});

test('a different account from Firebase than the gate verified is signed out again', async () => {
  const { d, calls } = deps({ signInWithIdToken: async () => signedIn('intruder@example.test') });
  assert.deepEqual(await signInFromPreviewGate(d), { kind: 'offer', email: 'owner@example.test' });
  assert.deepEqual(calls, ['take', 'signOut']);
});

test('signing out of the preview signs out here first, then goes to the gate\'s sign-out', async () => {
  const went: string[] = [];
  await signOutOfPreview((url) => went.push(url));
  assert.deepEqual(went, ['/V2Proto/signout']);
});
