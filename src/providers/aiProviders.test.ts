import assert from 'node:assert/strict';
import test from 'node:test';
import { AI_REVIEW_CONSENT_VERSION } from '../core/aiReview';
import { askForReview, testAiConnection, buildAiRequest, consentFor, destinationHost, normalisedOpenAiBaseUrl, readAiAnswer, staysOnThisComputer, AiReviewError, type AiProviderSettings } from './aiProviders';

const answer = JSON.stringify({ summary: 'Natural colour.', points: [], suggestion: { warmth: -0.2 } });
const local: AiProviderSettings = { kind: 'openai', key: '', model: 'llava', baseUrl: 'http://localhost:11434/v1', consent: null };
const agreed = (settings: AiProviderSettings): AiProviderSettings => ({ ...settings, consent: consentFor(AI_REVIEW_CONSENT_VERSION, settings) });

test('each provider names where the preview goes; a local model stays on this computer', () => {
  assert.equal(destinationHost({ kind: 'gemini' }), 'generativelanguage.googleapis.com');
  assert.equal(destinationHost({ kind: 'anthropic' }), 'api.anthropic.com');
  assert.equal(destinationHost(local), 'localhost:11434');
  assert.equal(staysOnThisComputer(local), true);
  assert.equal(staysOnThisComputer({ kind: 'openai', baseUrl: 'https://api.openai.com/v1' }), false);
  assert.equal(staysOnThisComputer({ kind: 'gemini' }), false);
});

test('requests carry the image and the question, the key only in a header, and nothing else about the photo', () => {
  const gemini = buildAiRequest({ kind: 'gemini', key: 'k1', model: 'models/gemini-x', consent: null }, 'Q', 'AAAA');
  assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
  assert.equal((gemini.init.headers as Record<string, string>)['x-goog-api-key'], 'k1');
  assert.ok(!gemini.url.includes('k1'), 'the key never goes in the address');
  const openai = buildAiRequest({ ...local, key: 'sk' }, 'Q', 'AAAA');
  assert.equal(openai.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal((openai.init.headers as Record<string, string>).authorization, 'Bearer sk');
  const body = JSON.parse(openai.init.body as string);
  assert.equal(body.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,AAAA');
  assert.equal((buildAiRequest(local, 'Q', 'A').init.headers as Record<string, string>).authorization, undefined, 'no key, no header');
});

test('answers are read from each reply shape; a safety refusal is reported as refused', () => {
  assert.equal(readAiAnswer('gemini', { candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] }), '{"a":1}');
  assert.equal(readAiAnswer('openai', { choices: [{ message: { content: 'x' } }] }), 'x');
  assert.equal(readAiAnswer('openai', { nope: 1 }), null);
  assert.throws(() => readAiAnswer('gemini', { candidates: [{ finishReason: 'SAFETY' }] }), AiReviewError);
  assert.throws(() => readAiAnswer('openai', { choices: [{ message: { refusal: 'no' } }] }), AiReviewError);
});

test('nothing is sent without agreement to this exact destination', async () => {
  let calls = 0;
  const fetcher = (async () => { calls += 1; return new Response('{}'); }) as typeof fetch;
  await assert.rejects(askForReview(local, AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, fetcher), /AiReviewError|setup/);
  // Agreement for one address doesn't cover another.
  const moved = { ...agreed(local), baseUrl: 'https://elsewhere.example/v1' };
  await assert.rejects(askForReview(moved, AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, fetcher));
  assert.equal(calls, 0);
});

test('a checked review comes back; a bad key or a garbled answer is said plainly', async () => {
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
  const review = await askForReview(agreed(local), AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, reply(200, { choices: [{ message: { content: answer } }] }));
  assert.deepEqual(review.suggestion, { warmth: -0.2 });
  await assert.rejects(askForReview(agreed(local), AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, reply(401, {})), (error: AiReviewError) => error.reason === 'key');
  await assert.rejects(askForReview(agreed(local), AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, reply(200, { choices: [{ message: { content: 'not json' } }] })), (error: AiReviewError) => error.reason === 'unreadable');
});

test('BYO AI accepts local Ollama and HTTPS but rejects unsafe remote addresses', () => {
  assert.equal(normalisedOpenAiBaseUrl(' http://localhost:11434/v1/ '), 'http://localhost:11434/v1');
  assert.equal(normalisedOpenAiBaseUrl('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1');
  assert.equal(normalisedOpenAiBaseUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1');
  for (const invalid of [
    'http://example.org/v1', 'http://localhost.evil.test/v1',
    'https://example.org/v1?token=secret', 'https://example.org/v1#secret',
    'https://user:pass@example.org/v1', 'file:///etc/passwd', 'javascript:alert(1)', 'example.org/v1',
  ]) {
    assert.throws(() => normalisedOpenAiBaseUrl(invalid), (error: AiReviewError) => error.reason === 'setup');
    assert.throws(() => buildAiRequest({ ...local, baseUrl: invalid, key: 'secret' }, 'Q', 'AAAA'), (error: AiReviewError) => error.reason === 'setup');
  }
});

test('consent is tied to the actual AI endpoint, not just a shared hostname', async () => {
  const allowed = { ...local, baseUrl: 'https://models.example.test/photography/v1' };
  const changed = { ...allowed, baseUrl: 'https://models.example.test/other/v1' };
  assert.notEqual(consentFor(AI_REVIEW_CONSENT_VERSION, allowed), consentFor(AI_REVIEW_CONSENT_VERSION, changed));
  const legacy = { ...allowed, consent: 'review-1@models.example.test' };
  let fetches = 0;
  const fetcher = (async () => { fetches++; return Response.json({}); }) as typeof fetch;
  await assert.rejects(askForReview(legacy, AI_REVIEW_CONSENT_VERSION, 'Q', 'AAAA', undefined, fetcher));
  await assert.rejects(askForReview({ ...changed, consent: agreed(allowed).consent }, AI_REVIEW_CONSENT_VERSION, 'Q', 'AAAA', undefined, fetcher));
  assert.equal(fetches, 0, 'no preview can be sent under stale consent');
});

test('InFlight AI is offered only where this build has a control plane, and never runs without one', async () => {
  const { availableAiProviderKinds } = await import('./aiProviders');
  assert.equal(availableAiProviderKinds().includes('inflight'), false);
  const inflight: AiProviderSettings = { kind: 'inflight', key: '', model: '', consent: null };
  const agreed = { ...inflight, consent: consentFor(AI_REVIEW_CONSENT_VERSION, inflight) };
  let calls = 0;
  const fetcher = (async () => { calls += 1; return new Response('{}'); }) as typeof fetch;
  await assert.rejects(askForReview(inflight, AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, fetcher), AiReviewError);
  await assert.rejects(askForReview(agreed, AI_REVIEW_CONSENT_VERSION, 'Q', 'A', undefined, fetcher), AiReviewError);
  assert.equal(calls, 0);
});

test('Test connection lists models only: no photo, the key only in a header, a bad key said plainly', async () => {
  const seen: { url: string; init?: RequestInit }[] = [];
  const answer = (status: number) => (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init });
    return new Response(JSON.stringify({ data: [] }), { status });
  }) as typeof fetch;
  await testAiConnection({ kind: 'openai', key: 'sk-local', model: 'llava', baseUrl: 'http://localhost:11434/v1', consent: null }, undefined, answer(200));
  assert.equal(seen[0].url, 'http://localhost:11434/v1/models');
  assert.equal(seen[0].init?.method, 'GET');
  assert.equal(seen[0].init?.body, undefined);
  assert.equal((seen[0].init?.headers as Record<string, string>).authorization, 'Bearer sk-local');
  await testAiConnection({ kind: 'anthropic', key: 'sk-ant', model: '', consent: null }, undefined, answer(200));
  assert.equal(seen[1].url, 'https://api.anthropic.com/v1/models?limit=1');
  assert.equal((seen[1].init?.headers as Record<string, string>)['x-api-key'], 'sk-ant');
  assert.ok(!seen[1].url.includes('sk-ant'));
  await assert.rejects(testAiConnection({ kind: 'anthropic', key: 'bad', model: '', consent: null }, undefined, answer(401)),
    (error: unknown) => error instanceof AiReviewError && error.reason === 'key');
  await assert.rejects(testAiConnection({ kind: 'gemini', key: '', model: '', consent: null }, undefined, answer(200)),
    (error: unknown) => error instanceof AiReviewError && error.reason === 'setup');
});

test('no credit left: 402 anywhere, OpenAI insufficient_quota, Gemini RESOURCE_EXHAUSTED; a plain rate limit is not', async () => {
  const { noCreditLeft } = await import('./aiProviders');
  assert.equal(noCreditLeft(402, null), true);
  assert.equal(noCreditLeft(429, { error: { code: 'insufficient_quota' } }), true);
  assert.equal(noCreditLeft(429, { error: { status: 'RESOURCE_EXHAUSTED' } }), true);
  assert.equal(noCreditLeft(429, { error: { code: 'rate_limit_exceeded' } }), false);
  assert.equal(noCreditLeft(500, null), false);
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  await assert.rejects(askForReview(agreed({ ...local, baseUrl: 'https://api.openai.com/v1', key: 'k' }), AI_REVIEW_CONSENT_VERSION, 'Q', 'AAAA', undefined, reply(429, { error: { code: 'insufficient_quota' } })),
    (error: unknown) => error instanceof AiReviewError && error.reason === 'credit');
});

test('Claude: the refusal fallback only for models that take it; effort not sent to models that refuse it', async () => {
  const { claudeTakesFallback, claudeTakesEffort } = await import('./aiProviders');
  assert.deepEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-haiku-5-5', 'claude-haiku-4-5'].map(claudeTakesFallback), [true, true, true, false, false]);
  assert.deepEqual(['claude-haiku-5-5', 'claude-opus-5-5', 'claude-haiku-4-5', 'claude-sonnet-4-5'].map(claudeTakesEffort), [true, true, false, false]);
});

test('model list: read with the key, no photo; key refused and no credit said plainly', async () => {
  const { listAiModels } = await import('./aiProviders');
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const ok = (async (url: string, init?: RequestInit) => { seen.push({ url, headers: init?.headers as Record<string, string> }); return new Response(JSON.stringify({ data: [{ id: 'gpt-5-nano' }] }), { status: 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await listAiModels('openai', 'sk-1', undefined, undefined, ok), [{ id: 'gpt-5-nano' }]);
  assert.deepEqual(seen, [{ url: 'https://api.openai.com/v1/models', headers: { authorization: 'Bearer sk-1' } }]);
  const status = (code: number) => (async () => new Response('{}', { status: code })) as unknown as typeof fetch;
  await assert.rejects(listAiModels('mistral', 'k', undefined, undefined, status(401)), (error: unknown) => error instanceof AiReviewError && error.reason === 'key');
  await assert.rejects(listAiModels('openrouter', 'k', undefined, undefined, status(402)), (error: unknown) => error instanceof AiReviewError && error.reason === 'credit');
  await assert.rejects(listAiModels('gemini', '', undefined, undefined, ok), (error: unknown) => error instanceof AiReviewError && error.reason === 'setup');
  await assert.rejects(listAiModels('custom', '', 'ftp://nope', undefined, ok), (error: unknown) => error instanceof AiReviewError && error.reason === 'setup');
});
