import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiKeyPlace, forgetAiSettings, loadAiKey, readAiSettings, resetAiSettingsForTests, saveAiSettings } from './aiSettings';
import type { SecretStore } from './secretStore';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

function setup(t: { after(fn: () => void): void }, opts: { refuse?: boolean } = {}) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const local = memoryStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
  const keychain = new Map<string, string>();
  const store: SecretStore = {
    where: () => 'keychain',
    get: async (n) => keychain.get(n) ?? null,
    set: async (n, v) => { if (opts.refuse) throw new Error('no'); if (v) keychain.set(n, v); else keychain.delete(n); },
    delete: async (n) => { keychain.delete(n); },
  };
  resetAiSettingsForTests(store);
  t.after(() => {
    resetAiSettingsForTests(null);
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return { local, keychain };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('an old plain key moves into the keychain once, and the plain copy is removed', async (t) => {
  const { local, keychain } = setup(t);
  local.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'anthropic', key: 'sk-old-plain', model: 'm', consent: 'review-1@api.anthropic.com' }));
  await loadAiKey();
  assert.equal(keychain.get('ai.byo.key'), 'sk-old-plain');
  const stored = JSON.parse(local.getItem('kestrel.ai.v1')!);
  assert.equal('key' in stored, false, 'no plain key left in localStorage');
  assert.equal(stored.consent, 'review-1@api.anthropic.com', 'the agreement is kept');
  assert.equal(readAiSettings()?.key, 'sk-old-plain');
  // A later start reads it from the keychain.
  resetAiSettingsForTests({ where: () => 'keychain', get: async (n) => keychain.get(n) ?? null, set: async () => undefined, delete: async () => undefined });
  assert.equal(readAiSettings()?.key, '');
  await loadAiKey();
  assert.equal(readAiSettings()?.key, 'sk-old-plain');
  assert.equal(aiKeyPlace(), 'keychain');
});

test('if the store refuses, the plain key stays (nothing lost) until it can be moved', async (t) => {
  const { local } = setup(t, { refuse: true });
  local.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'gemini', key: 'sk-keep', model: '', consent: null }));
  await loadAiKey();
  assert.equal(JSON.parse(local.getItem('kestrel.ai.v1')!).key, 'sk-keep');
  assert.equal(readAiSettings()?.key, 'sk-keep');
});

test('saving puts the key in the secret store only; forgetting removes both', async (t) => {
  const { local, keychain } = setup(t);
  saveAiSettings({ kind: 'openai', key: 'sk-new', model: 'llava', baseUrl: 'http://localhost:11434/v1', consent: null });
  await settle();
  assert.equal(local.getItem('kestrel.ai.v1')!.includes('sk-new'), false);
  assert.equal(keychain.get('ai.byo.key'), 'sk-new');
  assert.equal(readAiSettings()?.key, 'sk-new');
  assert.equal(readAiSettings()?.baseUrl, 'http://localhost:11434/v1');
  forgetAiSettings();
  await settle();
  assert.equal(local.getItem('kestrel.ai.v1'), null);
  assert.equal(keychain.has('ai.byo.key'), false);
  assert.equal(readAiSettings(), null);
});
