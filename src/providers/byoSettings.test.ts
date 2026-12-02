import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SecretName, SecretStore } from './secretStore';

const memoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, String(v)); }, removeItem: (k: string) => { map.delete(k); }, clear: () => map.clear(), key: () => null, get length() { return map.size; } } as Storage;
};
(globalThis as { localStorage?: Storage }).localStorage = memoryStorage();

const {
  byoAiSettings, byoKey, loadByoKeys, moveByoEntry, providerOfOldSetup, readByoEntries, removeByoEntry, resetByoForTests, saveByoEntry,
} = await import('./byoSettings.ts');

function secrets(initial: Partial<Record<SecretName, string>> = {}) {
  const map = new Map<SecretName, string>(Object.entries(initial) as [SecretName, string][]);
  const store: SecretStore = {
    where: () => 'keychain',
    get: async (name) => map.get(name) ?? null,
    set: async (name, value) => { if (value) map.set(name, value); else map.delete(name); },
    delete: async (name) => { map.delete(name); },
  };
  return { store, map };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('an earlier single setup becomes the first provider, with its key moved to that provider\'s own name; the old setup is left alone', async () => {
  localStorage.clear();
  localStorage.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'openai', model: 'qwen2.5vl', baseUrl: 'http://localhost:11434/v1', consent: 'review-1@http://localhost:11434/v1' }));
  const { store, map } = secrets({ 'ai.byo.key': 'sk-local' });
  resetByoForTests(store);
  assert.deepEqual(readByoEntries(), [{ provider: 'custom', model: 'qwen2.5vl', baseUrl: 'http://localhost:11434/v1', consent: 'review-1@http://localhost:11434/v1' }]);
  await loadByoKeys();
  assert.equal(map.get('ai.byo.key.custom'), 'sk-local');
  assert.equal(byoKey('custom'), 'sk-local');
  assert.equal(map.get('ai.byo.key'), 'sk-local');
  assert.ok(localStorage.getItem('kestrel.ai.v1'));
  assert.equal(JSON.parse(localStorage.getItem('inflight.v3.ai.providers.v1')!).moveKeyTo, undefined);
  assert.ok(!localStorage.getItem('inflight.v3.ai.providers.v1')!.includes('sk-local'));
});

test('an old plain key in storage moves too; the provider is told from the address', async () => {
  localStorage.clear();
  localStorage.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'gemini', key: 'g-plain', model: '', consent: null }));
  const { store, map } = secrets();
  resetByoForTests(store);
  await loadByoKeys();
  assert.equal(map.get('ai.byo.key.gemini'), 'g-plain');
  assert.equal(providerOfOldSetup('openai', 'https://api.openai.com/v1'), 'openai');
  assert.equal(providerOfOldSetup('openai', 'https://api.mistral.ai/v1'), 'mistral');
  assert.equal(providerOfOldSetup('openai', 'https://openrouter.ai/api/v1'), 'openrouter');
  assert.equal(providerOfOldSetup('openai', 'https://example.org/v1'), 'custom');
  assert.equal(providerOfOldSetup('anthropic', undefined), 'anthropic');
  assert.equal(providerOfOldSetup('inflight', undefined), null);
});

test('add, change in place, reorder and remove; each key in its own name; nothing in plain storage', async () => {
  localStorage.clear();
  const { store, map } = secrets();
  resetByoForTests(store);
  await loadByoKeys();
  saveByoEntry({ provider: 'gemini', model: 'gemini-2.5-flash-lite', consent: null }, 'g-key');
  saveByoEntry({ provider: 'anthropic', model: 'claude-haiku-5-5', consent: null }, 'a-key');
  saveByoEntry({ provider: 'gemini', model: 'gemini-3.1-flash-lite', consent: null });
  await settle();
  assert.deepEqual(readByoEntries().map((e) => [e.provider, e.model]), [['gemini', 'gemini-3.1-flash-lite'], ['anthropic', 'claude-haiku-5-5']]);
  assert.deepEqual([map.get('ai.byo.key.gemini'), map.get('ai.byo.key.anthropic')], ['g-key', 'a-key']);
  assert.ok(!localStorage.getItem('inflight.v3.ai.providers.v1')!.includes('key'));
  moveByoEntry('anthropic', -1);
  assert.deepEqual(readByoEntries().map((e) => e.provider), ['anthropic', 'gemini']);
  removeByoEntry('anthropic');
  await settle();
  assert.deepEqual(readByoEntries().map((e) => e.provider), ['gemini']);
  assert.equal(map.has('ai.byo.key.anthropic'), false);
  assert.equal(byoKey('anthropic'), '');
});

test('request settings: Gemini and Claude as themselves; OpenAI, Mistral and OpenRouter at their own addresses; an own address as given', () => {
  assert.deepEqual(byoAiSettings({ provider: 'anthropic', model: 'claude-haiku-5-5', consent: null }, 'k'), { kind: 'anthropic', key: 'k', model: 'claude-haiku-5-5', consent: null });
  assert.equal(byoAiSettings({ provider: 'openai', model: 'gpt-5-nano', consent: null }, 'k').baseUrl, 'https://api.openai.com/v1');
  assert.equal(byoAiSettings({ provider: 'mistral', model: 'pixtral-12b', consent: null }, 'k').baseUrl, 'https://api.mistral.ai/v1');
  assert.equal(byoAiSettings({ provider: 'openrouter', model: 'x', consent: null }, 'k').baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(byoAiSettings({ provider: 'custom', model: 'q', baseUrl: 'http://localhost:1234/v1', consent: null }, '').baseUrl, 'http://localhost:1234/v1');
});

test('a damaged list is read safely: unknown providers and repeats dropped', () => {
  localStorage.clear();
  localStorage.setItem('inflight.v3.ai.providers.v1', JSON.stringify({ entries: [{ provider: 'gemini', model: 1 }, { provider: 'nope' }, { provider: 'gemini', model: 'x' }, null] }));
  assert.deepEqual(readByoEntries(), [{ provider: 'gemini', model: '', consent: null }]);
});
