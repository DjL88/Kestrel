import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { openRouterKeyFrom, openRouterSignInPage } from '../core/byoAi';
import { SignInBlocked } from './oauthSession';
import { OpenRouterSignInError, signInToOpenRouter } from './openRouterSignIn';

test('the sign-in page: PKCE S256, the callback and state as given, the key labelled InFlight; no secret in it', () => {
  const url = new URL(openRouterSignInPage({ callbackUrl: 'http://localhost:53682/callback', challenge: 'abc', state: 's1' }));
  assert.equal(`${url.origin}${url.pathname}`, 'https://openrouter.ai/auth');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    callback_url: 'http://localhost:53682/callback', code_challenge: 'abc', code_challenge_method: 'S256', state: 's1', key_label: 'InFlight',
  });
});

test('the key from the answer, or nothing when the answer is not one', () => {
  assert.equal(openRouterKeyFrom({ key: 'sk-or-v1-abc' }), 'sk-or-v1-abc');
  for (const body of [null, {}, { key: '' }, { key: 7 }, { key: 'a b' }, { key: 'x'.repeat(513) }]) assert.equal(openRouterKeyFrom(body), null);
});

test('signing in: the code comes back, is swapped once for a key with the verifier whose hash was sent', async () => {
  let page = '';
  const sent: { url: string; body: Record<string, string> }[] = [];
  const key = await signInToOpenRouter({
    redirect: async (pageFor) => { page = pageFor('https://inflight.example/oauth-callback.html', 'state-1'); return { code: 'one-time', redirectUri: 'x' }; },
    fetch: (async (url: string, init?: RequestInit) => { sent.push({ url, body: JSON.parse(String(init?.body)) }); return new Response(JSON.stringify({ key: 'sk-or-v1-made-for-inflight' }), { status: 200 }); }) as unknown as typeof fetch,
  });
  assert.equal(key, 'sk-or-v1-made-for-inflight');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/auth/keys');
  assert.equal(sent[0].body.code, 'one-time');
  assert.equal(sent[0].body.code_challenge_method, 'S256');
  const challenge = new URL(page).searchParams.get('code_challenge');
  assert.equal(createHash('sha256').update(sent[0].body.code_verifier).digest('base64url'), challenge);
});

test('failures in plain categories: pop-up blocked, cancelled, the exchange refused or unreachable', async () => {
  const reason = async (deps: Parameters<typeof signInToOpenRouter>[0]) => {
    try { await signInToOpenRouter(deps); return 'none'; } catch (error) { return error instanceof OpenRouterSignInError ? error.reason : 'other'; }
  };
  const ok = async () => ({ code: 'c', redirectUri: 'r' });
  assert.equal(await reason({ redirect: async () => { throw new SignInBlocked(); } }), 'blocked');
  assert.equal(await reason({ redirect: async () => { throw new Error('Sign-in was cancelled. Nothing changed.'); } }), 'cancelled');
  assert.equal(await reason({ redirect: ok, fetch: (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch }), 'failed');
  assert.equal(await reason({ redirect: ok, fetch: (async () => new Response('{"key":""}', { status: 200 })) as unknown as typeof fetch }), 'failed');
  assert.equal(await reason({ redirect: ok, fetch: (async () => { throw new TypeError('network'); }) as unknown as typeof fetch }), 'failed');
});
