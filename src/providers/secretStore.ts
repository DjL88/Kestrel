/**
 * The person's own secrets (their AI provider's key), kept where PRODUCT-SPEC §5 says: "Keys live in the OS credential
 * store, never in a project backup."
 *
 * - Desktop app (Windows, macOS, Linux): the system keychain, through `src-tauri/src/secrets.rs` (`keyring` crate).
 * - A browser, or the phone and tablet apps (no keystore wired yet): this tab's session storage only, so the key is
 *   forgotten when the tab or app closes. The settings say so in plain words (`where`), never silently.
 * - If the desktop keychain refuses (for example no Secret Service on a Linux desktop), the store falls back to the
 *   session for this run and says so, rather than writing the key anywhere less safe.
 *
 * Values are never logged and never included in an error.
 */
import { isDesktopApp, isMobileShell } from './desktopShell';

/** The only names kept. Must match `ALLOWED` in `src-tauri/src/secrets.rs`. */
export type SecretName = 'ai.byo.key' | 'nas.webdav.password'
  // Bring your own AI, one key per provider (src/providers/byoSettings.ts).
  | 'ai.byo.key.gemini' | 'ai.byo.key.openai' | 'ai.byo.key.anthropic' | 'ai.byo.key.mistral' | 'ai.byo.key.openrouter' | 'ai.byo.key.custom';

/** Where a secret is kept: the system keychain, or only until this tab or app closes. */
export type SecretPlace = 'keychain' | 'session';

export interface SecretStore {
  readonly where: () => SecretPlace;
  get(name: SecretName): Promise<string | null>;
  /** An empty value removes the secret. */
  set(name: SecretName, value: string): Promise<void>;
  delete(name: SecretName): Promise<void>;
}

const SESSION_PREFIX = 'kestrel.secret.';

/** This tab's session storage; memory if even that is blocked. Forgotten when the tab or app closes. */
export function sessionSecretStore(): SecretStore {
  const memory = new Map<string, string>();
  const storage = (): Storage | null => {
    try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
  };
  return {
    where: () => 'session',
    async get(name) {
      try { const value = storage()?.getItem(SESSION_PREFIX + name); if (value != null) return value; } catch { /* use memory */ }
      return memory.get(name) ?? null;
    },
    async set(name, value) {
      if (!value) { await this.delete(name); return; }
      memory.set(name, value);
      try { storage()?.setItem(SESSION_PREFIX + name, value); } catch { /* memory only */ }
    },
    async delete(name) {
      memory.delete(name);
      try { storage()?.removeItem(SESSION_PREFIX + name); } catch { /* nothing stored */ }
    },
  };
}

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

async function tauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args);
}

/**
 * The desktop app's system keychain. If a keychain call fails, the store moves to the session for the rest of this run
 * (and `where()` says so), so the key is never written somewhere less safe than promised.
 */
export function keychainSecretStore(invoke: Invoke = tauriInvoke, fallback: SecretStore = sessionSecretStore()): SecretStore {
  let broken = false;
  const attempt = async <T>(run: () => Promise<T>, otherwise: () => Promise<T>): Promise<T> => {
    if (broken) return otherwise();
    try { return await run(); } catch {
      broken = true;
      return otherwise();
    }
  };
  return {
    where: () => (broken ? 'session' : 'keychain'),
    get: (name) => attempt(async () => (await invoke<string | null>('secret_get', { name })) ?? null, () => fallback.get(name)),
    set: (name, value) => attempt(() => invoke<void>('secret_set', { name, value }), () => fallback.set(name, value)),
    delete: (name) => attempt(() => invoke<void>('secret_delete', { name }), () => fallback.delete(name)),
  };
}

/** True where the system keychain is wired: the desktop app on Windows, macOS or Linux. */
export const hasSystemKeychain = (): boolean => isDesktopApp() && !isMobileShell();

let shared: SecretStore | null = null;
/** The secret store for this device. */
export function secretStore(): SecretStore {
  shared ??= hasSystemKeychain() ? keychainSecretStore() : sessionSecretStore();
  return shared;
}

/** Tests only. */
export function resetSecretStoreForTests(store: SecretStore | null = null): void {
  shared = store;
}
