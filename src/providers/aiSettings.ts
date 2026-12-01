import { useSyncExternalStore } from 'react';
import { AI_PROVIDER_KINDS, DEFAULT_AI_MODEL, type AiProviderSettings } from './aiProviders';
import { secretStore, type SecretName, type SecretPlace, type SecretStore } from './secretStore';

/**
 * The person's own AI: provider, model, address and agreement in this device's storage; the **key** in the secret store
 * (`secretStore.ts`: the system keychain in the desktop app, this session only elsewhere), never in plain storage and
 * never in a project backup or sync (PRODUCT-SPEC §5).
 *
 * Earlier versions kept the key in plain text in `kestrel.ai.v1`. `loadAiKey` moves it into the secret store once,
 * then removes the plain copy.
 */
const KEY = 'kestrel.ai.v1';
const SECRET: SecretName = 'ai.byo.key';

let aiKey = '';
let keyVersion = 0;
let keyLoaded = false;
let store: SecretStore | null = null;
const secrets = () => (store ??= secretStore());

function readRaw(): (Partial<AiProviderSettings> & Record<string, unknown>) | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Partial<AiProviderSettings> & Record<string, unknown>) | null;
    return raw && typeof raw === 'object' ? raw : null;
  } catch { return null; }
}

function writeRaw(value: object): void {
  try { localStorage.setItem(KEY, JSON.stringify(value)); } catch { /* kept for this visit only */ }
}

export function readAiSettings(): AiProviderSettings | null {
  const raw = readRaw();
  if (!raw || !AI_PROVIDER_KINDS.includes(raw.kind as never)) return null;
  // A plain key still in storage (not yet moved) is used until `loadAiKey` has moved it.
  const plain = typeof raw.key === 'string' ? raw.key : '';
  return {
    kind: raw.kind!,
    key: aiKey || plain,
    model: typeof raw.model === 'string' ? raw.model : DEFAULT_AI_MODEL[raw.kind!],
    ...(typeof raw.baseUrl === 'string' ? { baseUrl: raw.baseUrl } : {}),
    consent: typeof raw.consent === 'string' ? raw.consent : null,
  };
}

/**
 * Reads the key from the secret store, and moves a plain key left by an earlier version into it (then removes the plain
 * copy). The keychain is only touched when the person has set up their own AI.
 */
export async function loadAiKey(): Promise<void> {
  const raw = readRaw();
  const plain = typeof raw?.key === 'string' ? raw.key : '';
  try {
    if (plain) {
      await secrets().set(SECRET, plain);
      // Stored safely: remove the plain copy. Re-read first, so a change made meanwhile isn't overwritten.
      const now = readRaw();
      if (now && now.key === plain) {
        const { key: _plain, ...rest } = now;
        writeRaw(rest);
      }
      aiKey = plain;
    } else if (raw) {
      aiKey = (await secrets().get(SECRET)) ?? '';
    }
  } catch { /* the store said no: the plain copy, if any, stays until it can be moved */ }
  keyLoaded = true;
  keyVersion += 1;
  notify();
}

export function saveAiSettings(settings: AiProviderSettings): void {
  const { key, ...rest } = settings;
  writeRaw(rest);
  aiKey = key;
  keyVersion += 1;
  notify();
  void secrets().set(SECRET, key).catch(() => undefined).finally(notify);
}

/** Removes the key and the agreement from this device. */
export function forgetAiSettings(): void {
  try { localStorage.removeItem(KEY); } catch { /* nothing stored */ }
  aiKey = '';
  keyVersion += 1;
  notify();
  void secrets().delete(SECRET).catch(() => undefined).finally(notify);
}

/** Where the key is kept on this device, for the settings to say so plainly. */
export const aiKeyPlace = (): SecretPlace => secrets().where();
/** True once the key has been read from the secret store (or there was nothing to read). */
export const aiKeyLoaded = (): boolean => keyLoaded;

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
let snapshot = readAiSettings();
let snapshotRaw: string | null = null;
let snapshotVersion = -1;
function current() {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { return snapshot; }
  if (raw !== snapshotRaw || keyVersion !== snapshotVersion) {
    snapshotRaw = raw; snapshotVersion = keyVersion; snapshot = readAiSettings();
  }
  return snapshot;
}

export const useAiSettings = (): AiProviderSettings | null => useSyncExternalStore(subscribe, current, current);
export const useAiKeyPlace = (): SecretPlace => useSyncExternalStore(subscribe, aiKeyPlace, aiKeyPlace);

/** Tests only: a fresh start with the given store. */
export function resetAiSettingsForTests(next: SecretStore | null): void {
  store = next; aiKey = ''; keyLoaded = false; keyVersion += 1;
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') void loadAiKey();
