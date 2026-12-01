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

/**
 * The service's access token, when it needs one. Kept for this window only (sessionStorage), never in the address and
 * never with the Settings switch, so it goes when the window closes.
 */
export const PROCESSING_TOKEN_KEY = 'inflight.processing.token.v1';
const sessionStore = (): Store => (typeof sessionStorage === 'undefined' ? null : sessionStorage);

export function readProcessingToken(storage: Store = sessionStore()): string | null {
  try { const value = storage?.getItem(PROCESSING_TOKEN_KEY)?.trim(); return value ? value.slice(0, 4096) : null; } catch { return null; }
}

export function saveProcessingToken(token: string | null, storage: Store = sessionStore()): void {
  try { storage?.setItem(PROCESSING_TOKEN_KEY, (token ?? '').trim().slice(0, 4096)); } catch { /* kept nowhere */ }
}

/** The upload speed last measured by a cloud save (bytes per second), for the next break-even estimate. */
export const PROCESSING_UPLINK_KEY = 'inflight.processing.uplink.v1';

export function readMeasuredUplink(storage: Store = defaultStore()): number | null {
  try { const n = Number(storage?.getItem(PROCESSING_UPLINK_KEY)); return Number.isFinite(n) && n > 0 ? n : null; } catch { return null; }
}

/** Remembers a measured send (ignored when too small to mean anything). */
export function recordUplink(bytes: number, ms: number, storage: Store = defaultStore()): void {
  if (!(bytes >= 2_000_000) || !(ms > 0)) return;
  try { storage?.setItem(PROCESSING_UPLINK_KEY, String(Math.round((bytes / ms) * 1000))); } catch { /* not remembered */ }
}

// ---------------------------------------------------------------- per-stage switches (hybrid pipeline)

/**
 * The stages that may use cloud processing besides saves, each switched on separately in Settings › Cloud processing
 * (all off by default). Switching one on records the person's consent for that stage, with the time and the wording's
 * version, because these stages run ahead of the person (edit previews of picks, subject models) rather than on a
 * confirmed job. Saves keep their own per-save confirmation (share/CloudConfirm.tsx) and follow the main switch.
 */
export const PROCESSING_STAGES_KEY = 'inflight.processing.stages.v1';
export const STAGE_CONSENT_VERSION = 1;
export type OptionalCloudStage = 'develop-half' | 'analyse';
export const OPTIONAL_CLOUD_STAGES: readonly OptionalCloudStage[] = ['develop-half', 'analyse'];

export interface StageConsents { version: number; on: Partial<Record<OptionalCloudStage, number>> }

export function readStageConsents(storage: Store = defaultStore()): StageConsents {
  try {
    const value = JSON.parse(storage?.getItem(PROCESSING_STAGES_KEY) ?? 'null') as StageConsents | null;
    if (!value || value.version !== STAGE_CONSENT_VERSION || typeof value.on !== 'object' || !value.on) return { version: STAGE_CONSENT_VERSION, on: {} };
    const on: StageConsents['on'] = {};
    for (const stage of OPTIONAL_CLOUD_STAGES) { const at = value.on[stage]; if (typeof at === 'number' && Number.isFinite(at) && at > 0) on[stage] = at; }
    return { version: STAGE_CONSENT_VERSION, on };
  } catch { return { version: STAGE_CONSENT_VERSION, on: {} }; }
}

/** Switch one stage on (recording when) or off. Returns what is in force afterwards: an unsaved switch-on is off. */
export function saveStageSwitch(stage: OptionalCloudStage, on: boolean, nowMs: number, storage: Store = defaultStore()): StageConsents {
  const next = readStageConsents(storage);
  if (on) next.on[stage] = nowMs; else delete next.on[stage];
  try { if (!storage) throw new Error('no storage'); storage.setItem(PROCESSING_STAGES_KEY, JSON.stringify(next)); } catch {
    const kept = readStageConsents(storage);
    return kept;
  }
  return next;
}

/**
 * Which stages may use the cloud now, for `routeStage` (src/core/processingTarget.ts). Saves (`export`, `develop-full`)
 * follow the main switch, because each save is confirmed by the person; the others need their own switch as well.
 * Import and culling (`measure`, `cull`) never do: measuring a small preview here is faster than sending it.
 */
export function cloudStageSwitches(settings = readProcessingSettings(), consents = readStageConsents()): Record<import('../core/processingTarget').PipelineStage, boolean> {
  const on = settings.cloudEnabled && !!settings.endpoint;
  return {
    measure: false, cull: false,
    'develop-full': on, export: on,
    'develop-half': on && !!consents.on['develop-half'],
    analyse: on && !!consents.on.analyse,
  };
}
