import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keychainSecretStore, sessionSecretStore, type SecretStore } from './secretStore';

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

test('the session store keeps a secret for this tab only and says so', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const storage = memoryStorage();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous); else Reflect.deleteProperty(globalThis, 'sessionStorage'); });
  const store = sessionSecretStore();
  assert.equal(store.where(), 'session');
  assert.equal(await store.get('ai.byo.key'), null);
  await store.set('ai.byo.key', 'sk-test');
  assert.equal(await store.get('ai.byo.key'), 'sk-test');
  assert.equal(storage.getItem('kestrel.secret.ai.byo.key'), 'sk-test');
  await store.set('ai.byo.key', '');
  assert.equal(await store.get('ai.byo.key'), null);
});

test('the desktop store uses the keychain commands with the fixed name', async () => {
  const calls: { command: string; args?: Record<string, unknown> }[] = [];
  const kept = new Map<string, string>();
  const store = keychainSecretStore(async <T>(command: string, args?: Record<string, unknown>) => {
    calls.push({ command, args });
    const name = String(args?.name);
    if (command === 'secret_set') kept.set(name, String(args?.value));
    if (command === 'secret_delete') kept.delete(name);
    return (command === 'secret_get' ? kept.get(name) ?? null : undefined) as T;
  });
  assert.equal(store.where(), 'keychain');
  await store.set('ai.byo.key', 'sk-desk');
  assert.equal(await store.get('ai.byo.key'), 'sk-desk');
  await store.delete('ai.byo.key');
  assert.equal(await store.get('ai.byo.key'), null);
  assert.deepEqual(calls.map((c) => c.command), ['secret_set', 'secret_get', 'secret_delete', 'secret_get']);
  assert.ok(calls.every((c) => c.args?.name === 'ai.byo.key'));
});

test('a keychain that refuses moves to the session and says so, never anywhere less safe', async () => {
  const fallbackKept = new Map<string, string>();
  const fallback: SecretStore = {
    where: () => 'session',
    get: async (n) => fallbackKept.get(n) ?? null,
    set: async (n, v) => { fallbackKept.set(n, v); },
    delete: async (n) => { fallbackKept.delete(n); },
  };
  const store = keychainSecretStore(async () => { throw new Error('The system keychain isn\'t available: no access'); }, fallback);
  await store.set('ai.byo.key', 'sk-linux');
  assert.equal(store.where(), 'session');
  assert.equal(await store.get('ai.byo.key'), 'sk-linux');
});
