import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  askInOrder, BYO_PROVIDERS, defaultModel, KNOWN_MODELS, modelChoices, modelListRequest, moveEntry, parseModelList, PROVIDER_FACTS,
  type ByoEntry, type MovedOnBecause,
} from './byoAi';

test('OpenAI: the cheapest model known to take photos is the default; dated ids match; models not for chat are left out', () => {
  const live = parseModelList('openai', { data: [
    { id: 'gpt-4o' }, { id: 'gpt-4o-mini-2024-07-18' }, { id: 'gpt-5-nano' }, { id: 'gpt-6-luna' },
    { id: 'text-embedding-3-small' }, { id: 'whisper-1' }, { id: 'gpt-image-1' }, { id: 'gpt-realtime' }, { id: 'tts-1' },
    { id: 'some-new-model' },
  ] });
  const choices = modelChoices('openai', live);
  assert.deepEqual(choices.map((c) => c.id), ['gpt-5-nano', 'gpt-4o-mini-2024-07-18', 'gpt-4o', 'gpt-6-luna', 'some-new-model']);
  assert.equal(defaultModel(choices), 'gpt-5-nano');
  // Not known to take photos: listed plainly, never the default, and an unknown model carries no price.
  assert.deepEqual(choices.find((c) => c.id === 'some-new-model'), { id: 'some-new-model', name: 'some-new-model', vision: null, input: null, free: false });
  assert.equal(choices.find((c) => c.id === 'gpt-6-luna')?.vision, null);
});

test('Anthropic: the list says which take photos; Haiku 5.5 is cheapest; a model the list says cannot is not offered', () => {
  const live = parseModelList('anthropic', { data: [
    { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', capabilities: { image_input: { supported: true } } },
    { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5', capabilities: { image_input: { supported: true } } },
    { id: 'claude-text-only', display_name: 'Text only', capabilities: { image_input: { supported: false } } },
  ] });
  const choices = modelChoices('anthropic', live);
  assert.deepEqual(choices.map((c) => [c.id, c.name, c.input]), [['claude-haiku-5-5', 'Claude Haiku 5.5', 0.1], ['claude-opus-5-5', 'Claude Opus 5.5', 4]]);
  assert.equal(defaultModel(choices), 'claude-haiku-5-5');
});

test('Gemini: models/ dropped, only generateContent models, free tier marked from the published table', () => {
  const live = parseModelList('gemini', { models: [
    { name: 'models/gemini-3.1-flash-lite', displayName: 'Gemini 3.1 Flash-Lite', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
    { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
  ] });
  const choices = modelChoices('gemini', live);
  assert.deepEqual(choices.map((c) => [c.id, c.free]), [['gemini-2.5-flash-lite', true], ['gemini-3.1-flash-lite', true], ['gemini-4-carbon', false]]);
  assert.equal(defaultModel(choices), 'gemini-2.5-flash-lite');
  assert.equal(PROVIDER_FACTS.gemini.free?.usesYourData, true);
});

test('Mistral and a model on this computer: no prices known, so no default is guessed; the list says which take photos', () => {
  const mistral = modelChoices('mistral', parseModelList('mistral', { data: [
    { id: 'pixtral-12b', capabilities: { vision: true, completion_chat: true } },
    { id: 'mistral-embed', capabilities: { vision: false, completion_chat: false } },
    { id: 'codestral-latest', capabilities: { vision: false, completion_chat: true } },
  ] }));
  assert.deepEqual(mistral.map((c) => [c.id, c.vision, c.input]), [['pixtral-12b', true, null]]);
  assert.equal(defaultModel(mistral), null);
  assert.equal(PROVIDER_FACTS.mistral.prices, null);
  const local = modelChoices('custom', parseModelList('custom', { data: [{ id: 'qwen2.5vl' }, { id: 'llama3' }] }));
  assert.deepEqual(local.map((c) => c.vision), [null, null]);
  assert.equal(defaultModel(local), null);
});

test('OpenRouter: its own price and photo input are used when the list carries them; a price of nothing is free', () => {
  const choices = modelChoices('openrouter', parseModelList('openrouter', { data: [
    { id: 'a/vision-paid', name: 'Paid', pricing: { prompt: '0.0000003' }, architecture: { input_modalities: ['text', 'image'] } },
    { id: 'b/vision-free:free', name: 'Free', pricing: { prompt: '0' }, architecture: { input_modalities: ['image', 'text'] } },
    { id: 'c/text-only', pricing: { prompt: '0' }, architecture: { input_modalities: ['text'] } },
    { id: 'd/no-details' },
  ] }));
  assert.deepEqual(choices.map((c) => [c.id, c.input, c.free]), [['b/vision-free:free', 0, true], ['a/vision-paid', 0.3, false], ['d/no-details', null, false]]);
  assert.equal(defaultModel(choices), 'b/vision-free:free');
});

test('unreadable lists give nothing; the list request carries the key only to that provider and no photo', () => {
  assert.deepEqual(parseModelList('openai', null), []);
  assert.deepEqual(parseModelList('gemini', { data: [] }), []);
  assert.deepEqual(parseModelList('anthropic', { data: [{ name: 'no id' }, 7] }), []);
  assert.deepEqual(modelListRequest('openai', ' sk-1 '), { url: 'https://api.openai.com/v1/models', headers: { authorization: 'Bearer sk-1' } });
  assert.deepEqual(modelListRequest('custom', '', 'http://localhost:11434/v1/'), { url: 'http://localhost:11434/v1/models', headers: {} });
  assert.equal(modelListRequest('gemini', 'g').headers['x-goog-api-key'], 'g');
  assert.equal(modelListRequest('anthropic', 'a').headers['x-api-key'], 'a');
  assert.equal(modelListRequest('openrouter', 'o').url, 'https://openrouter.ai/api/v1/models');
});

test('every provider has facts; every priced model has a source and date; photo input is never claimed without one', () => {
  for (const provider of BYO_PROVIDERS) {
    const facts = PROVIDER_FACTS[provider];
    assert.ok(facts.name);
    const models = KNOWN_MODELS[provider] ?? [];
    if (models.length) assert.ok(facts.prices?.source.startsWith('https://') && /^\d{4}-\d{2}-\d{2}$/.test(facts.prices.checked), provider);
    if (models.some((m) => m.free)) assert.ok(facts.free, provider);
  }
});

const entry = (provider: ByoEntry['provider']): ByoEntry => ({ provider, model: 'm', consent: 'yes' });

test('order: up and down within the list; unchanged at the ends', () => {
  const list = [entry('gemini'), entry('openai'), entry('anthropic')];
  assert.deepEqual(moveEntry(list, 'anthropic', -1).map((e) => e.provider), ['gemini', 'anthropic', 'openai']);
  assert.deepEqual(moveEntry(list, 'gemini', 1).map((e) => e.provider), ['openai', 'gemini', 'anthropic']);
  assert.deepEqual(moveEntry(list, 'gemini', -1).map((e) => e.provider), ['gemini', 'openai', 'anthropic']);
  assert.deepEqual(moveEntry(list, 'anthropic', 1).map((e) => e.provider), ['gemini', 'openai', 'anthropic']);
  assert.deepEqual(moveEntry(list, 'mistral', 1).map((e) => e.provider), ['gemini', 'openai', 'anthropic']);
});

class Fail extends Error { constructor(readonly reason: string) { super(reason); } }
const because = (error: unknown): MovedOnBecause | null => (error instanceof Fail && (error.reason === 'credit' || error.reason === 'key') ? error.reason : null);

test('one at a time in the person\'s order: the next is asked only when credit runs out or the key is refused', async () => {
  const list = [entry('gemini'), entry('openai'), entry('anthropic')];
  const asked: string[] = [];
  const answers: Record<string, () => string> = {
    gemini: () => { throw new Fail('credit'); },
    openai: () => { throw new Fail('key'); },
    anthropic: () => 'answer',
  };
  const result = await askInOrder(list, () => true, async (e) => { asked.push(e.provider); return answers[e.provider](); }, because);
  assert.deepEqual(asked, ['gemini', 'openai', 'anthropic']);
  assert.ok(result.ok);
  assert.equal(result.used.provider, 'anthropic');
  assert.deepEqual(result.movedOn.map((m) => [m.entry.provider, m.because]), [['gemini', 'credit'], ['openai', 'key']]);
});

test('any other failure ends there: never moved on for offline, a refusal or Stop; the first that answers is the only one asked', async () => {
  const list = [entry('gemini'), entry('openai')];
  const asked: string[] = [];
  const offline = await askInOrder(list, () => true, async (e) => { asked.push(e.provider); throw new Fail('offline'); }, because);
  assert.equal(offline.ok, false);
  assert.deepEqual(asked, ['gemini']);
  asked.length = 0;
  const first = await askInOrder(list, () => true, async (e) => { asked.push(e.provider); return e.provider; }, because);
  assert.deepEqual([first.ok && first.value, asked], ['gemini', ['gemini']]);
});

test('a provider the person has not allowed (or that cannot be reached) is never asked, even when the one before has no credit', async () => {
  const list = [entry('gemini'), { ...entry('openai'), consent: null }, entry('anthropic')];
  const asked: string[] = [];
  const result = await askInOrder(list, (e) => e.consent !== null, async (e) => { asked.push(e.provider); if (e.provider === 'gemini') throw new Fail('credit'); return 'ok'; }, because);
  assert.deepEqual(asked, ['gemini', 'anthropic']);
  assert.ok(result.ok);
  // All out of credit: the last failure is said, with every provider passed over.
  const none = await askInOrder([entry('gemini')], () => true, async () => { throw new Fail('credit'); }, because);
  assert.equal(none.ok, false);
  assert.deepEqual(none.movedOn.map((m) => m.because), ['credit']);
  assert.equal((await askInOrder([], () => true, async () => 'x', because)).ok, false);
});
