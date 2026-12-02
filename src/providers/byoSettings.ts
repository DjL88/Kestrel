import { useSyncExternalStore } from 'react';
import { BYO_PROVIDERS, moveEntry, PROVIDER_FACTS, type ByoEntry, type ByoProvider } from '../core/byoAi';
import type { AiProviderSettings } from './aiProviders';
import { secretStore, type SecretName, type SecretPlace, type SecretStore } from './secretStore';

/**
 * V3's Bring your own AI providers, in the person's order (owner, 2 Dec 2026). The list (provider, model, address,
 * agreement) is in this device's storage; each **key** is in the secret store (the system keychain in the desktop app,
 * this session only elsewhere), one name per provider, never in plain storage and never in a backup or sync.
 *
 * A setup from before (one provider in `kestrel.ai.v1`, its key under `ai.byo.key`) becomes the first entry the first
 * time this is read; the earlier setup is left as it was.
 */
const LIST = 'inflight.v3.ai.providers.v1';
const OLD = 'kestrel.ai.v1';
const OLD_SECRET: SecretName = 'ai.byo.key';
export const byoSecretName = (provider: ByoProvider): SecretName => `ai.byo.key.${provider}` as SecretName;

interface Stored { entries: ByoEntry[]; /** A key still to move from the earlier setup's secret. */ moveKeyTo?: ByoProvider }

let store: SecretStore | null = null;
const secrets = () => (store ??= secretStore());
let keys: Partial<Record<ByoProvider, string>> = {};
let version = 0;
let keysLoaded = false;

function readJson(name: string): unknown {
  try { return JSON.parse(localStorage.getItem(name) ?? 'null'); } catch { return null; }
}
function write(value: Stored): void {
  try { localStorage.setItem(LIST, JSON.stringify(value)); } catch { /* kept for this visit only */ }
  version += 1;
  notify();
}

const isProvider = (value: unknown): value is ByoProvider => BYO_PROVIDERS.includes(value as ByoProvider);

function cleanEntry(raw: unknown): ByoEntry | null {
  const entry = raw as Partial<ByoEntry> | null;
  if (!entry || !isProvider(entry.provider)) return null;
  return {
    provider: entry.provider,
    model: typeof entry.model === 'string' ? entry.model : '',
    ...(entry.provider === 'custom' && typeof entry.baseUrl === 'string' ? { baseUrl: entry.baseUrl } : {}),
    consent: typeof entry.consent === 'string' ? entry.consent : null,
  };
}

/** Which provider an earlier single setup was, from its kind and address. */
export function providerOfOldSetup(kind: unknown, baseUrl: unknown): ByoProvider | null {
  if (kind === 'gemini' || kind === 'anthropic') return kind;
  if (kind !== 'openai') return null;
  let host = '';
  try { host = new URL(String(baseUrl ?? '')).host; } catch { return 'custom'; }
  for (const provider of ['openai', 'mistral', 'openrouter'] as const) {
    if (host && host === new URL(PROVIDER_FACTS[provider].baseUrl!).host) return provider;
  }
  return 'custom';
}

function readStored(): Stored {
  const saved = readJson(LIST) as Partial<Stored> | null;
  if (saved && Array.isArray(saved.entries)) {
    const seen = new Set<ByoProvider>();
    const entries = saved.entries.map(cleanEntry).filter((entry): entry is ByoEntry => !!entry && !seen.has(entry.provider) && !!seen.add(entry.provider));
    return { entries, ...(isProvider(saved.moveKeyTo) ? { moveKeyTo: saved.moveKeyTo } : {}) };
  }
  // First read: an earlier single setup becomes the first provider.
  const old = readJson(OLD) as { kind?: unknown; model?: unknown; baseUrl?: unknown; consent?: unknown } | null;
  const provider = old ? providerOfOldSetup(old.kind, old.baseUrl) : null;
  if (!old || !provider) return { entries: [] };
  const entry = cleanEntry({ provider, model: old.model, baseUrl: old.baseUrl, consent: old.consent });
  const moved: Stored = { entries: entry ? [entry] : [], moveKeyTo: provider };
  try { localStorage.setItem(LIST, JSON.stringify(moved)); } catch { /* moved again next time */ }
  return moved;
}

/**
 * Reads each provider's key from the secret store, and moves an earlier setup's key across (plain copy or `ai.byo.key`).
 * The keychain is only touched when the person has set up their own AI.
 */
export async function loadByoKeys(): Promise<void> {
  const stored = readStored();
  const next: Partial<Record<ByoProvider, string>> = {};
  try {
    if (stored.moveKeyTo) {
      const plain = (readJson(OLD) as { key?: unknown } | null)?.key;
      const key = typeof plain === 'string' && plain ? plain : (await secrets().get(OLD_SECRET)) ?? '';
      if (key) await secrets().set(byoSecretName(stored.moveKeyTo), key);
      const { moveKeyTo: _done, ...rest } = readStored();
      write(rest);
    }
    for (const entry of stored.entries) next[entry.provider] = (await secrets().get(byoSecretName(entry.provider))) ?? '';
  } catch { /* the store said no: keys stay unknown until it can be read */ }
  keys = next;
  keysLoaded = true;
  version += 1;
  notify();
}

/** The person's providers, in their order. */
export const readByoEntries = (): ByoEntry[] => readStored().entries;
/** A provider's key on this device ('' when none). Never shown, logged or sent anywhere but that provider. */
export const byoKey = (provider: ByoProvider): string => keys[provider] ?? '';
export const byoKeysLoaded = (): boolean => keysLoaded;

/** Add a provider at the end of the order, or change one already there (in place). An undefined key leaves the key as it is. */
export function saveByoEntry(entry: ByoEntry, key?: string): void {
  const stored = readStored();
  const clean = cleanEntry(entry);
  if (!clean) return;
  const at = stored.entries.findIndex((e) => e.provider === clean.provider);
  const entries = [...stored.entries];
  if (at >= 0) entries[at] = clean; else entries.push(clean);
  if (key !== undefined) {
    keys = { ...keys, [clean.provider]: key.trim() };
    void secrets().set(byoSecretName(clean.provider), key.trim()).catch(() => undefined).finally(notify);
  }
  write({ ...stored, entries });
}

/** Remove a provider: its settings, its agreement and its key. */
export function removeByoEntry(provider: ByoProvider): void {
  const stored = readStored();
  const { [provider]: _gone, ...rest } = keys;
  keys = rest;
  void secrets().delete(byoSecretName(provider)).catch(() => undefined).finally(notify);
  write({ ...stored, entries: stored.entries.filter((e) => e.provider !== provider) });
}

/** Move a provider up (-1) or down (+1) in the order. */
export function moveByoEntry(provider: ByoProvider, step: -1 | 1): void {
  const stored = readStored();
  write({ ...stored, entries: moveEntry(stored.entries, provider, step) });
}

/** The request settings for one provider, with its key: what aiProviders.ts asks with. */
export function byoAiSettings(entry: ByoEntry, key = byoKey(entry.provider)): AiProviderSettings {
  if (entry.provider === 'gemini' || entry.provider === 'anthropic') return { kind: entry.provider, key, model: entry.model, consent: entry.consent };
  const baseUrl = entry.provider === 'custom' ? entry.baseUrl ?? '' : PROVIDER_FACTS[entry.provider].baseUrl!;
  return { kind: 'openai', key, model: entry.model, baseUrl, consent: entry.consent };
}

export const byoKeyPlace = (): SecretPlace => secrets().where();

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
let snapshot: ByoEntry[] = [];
let snapshotRaw: string | null | undefined;
let snapshotVersion = -1;
function current(): ByoEntry[] {
  let raw: string | null = null;
  try { raw = localStorage.getItem(LIST); } catch { return snapshot; }
  if (raw !== snapshotRaw || version !== snapshotVersion) {
    snapshot = readByoEntries();
    // Re-read after a first-time move, which writes the list.
    try { snapshotRaw = localStorage.getItem(LIST); } catch { snapshotRaw = raw; }
    snapshotVersion = version;
  }
  return snapshot;
}

/** The person's providers, in their order; re-renders when they or their keys change. */
export const useByoEntries = (): ByoEntry[] => useSyncExternalStore(subscribe, current, current);
/** Changes whenever a key is read, saved or removed, so a component can re-read `byoKey`. */
export const useByoKeysVersion = (): number => useSyncExternalStore(subscribe, () => version, () => version);
export const useByoKeyPlace = (): SecretPlace => useSyncExternalStore(subscribe, byoKeyPlace, byoKeyPlace);

/** Tests only: a fresh start with the given store. */
export function resetByoForTests(next: SecretStore | null): void {
  store = next; keys = {}; keysLoaded = false; version += 1;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') void loadByoKeys();
