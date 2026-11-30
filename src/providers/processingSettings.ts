import { DEFAULT_PROCESSING_SETTINGS, parseProcessingEndpoint, parseProcessingSettings, type ProcessingSettings } from '../core/processingTarget';

/**
 * The Settings switch for cloud processing (src/core/processingTarget.ts), remembered on this device. Off by default.
 * The endpoint is an address, never a credential. A build may suggest one with `VITE_INFLIGHT_PROCESSING_URL`; it is
 * only filled in for the person to see, and cloud stays off until they switch it on themselves.
 */
export const PROCESSING_SETTINGS_KEY = 'inflight.processing.v1';

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
const defaultStore = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);

/** The endpoint this build suggests, or null. */
export function suggestedProcessingEndpoint(): string | null {
  let value: unknown;
  try { value = (import.meta as unknown as { env?: Record<string, unknown> }).env?.VITE_INFLIGHT_PROCESSING_URL; } catch { value = undefined; }
  return parseProcessingEndpoint(value);
}

/** What is in force now. Unreadable storage means off, never on. */
export function readProcessingSettings(storage: Store = defaultStore(), suggested: string | null = suggestedProcessingEndpoint()): ProcessingSettings {
  let stored: ProcessingSettings = { ...DEFAULT_PROCESSING_SETTINGS };
  try {
    const text = storage?.getItem(PROCESSING_SETTINGS_KEY);
    if (text) stored = parseProcessingSettings(JSON.parse(text));
  } catch { stored = { ...DEFAULT_PROCESSING_SETTINGS }; }
  return stored.endpoint ? stored : { cloudEnabled: false, endpoint: suggested };
}

/** Remember a change the person made. Returns what is in force afterwards: a switch-on that could not be saved is not on. */
export function saveProcessingSettings(next: ProcessingSettings, storage: Store = defaultStore()): ProcessingSettings {
  const clean = parseProcessingSettings(next);
  try { storage?.setItem(PROCESSING_SETTINGS_KEY, JSON.stringify(clean)); } catch { return { ...clean, cloudEnabled: false }; }
  return storage ? clean : { ...clean, cloudEnabled: false };
}
