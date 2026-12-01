/**
 * Per-batch consent for the background stages of the hybrid pipeline (edit previews of picks, subject models).
 *
 * Settings › Cloud processing › "Also use it for" only makes a stage ELIGIBLE. Nothing of a photo is sent until the
 * person has confirmed a batch that names those photos, their size and the service's address
 * (`stageConsentText`). Until then (and after "Keep on this device") they run on this device. A consent covers exactly
 * the confirmed photos at exactly the confirmed address: a new batch, or a changed address, is asked again. Consents
 * for a batch live for this window only.
 *
 * Standing consent (owner, 1 Dec 2026: "standing always"): the card also offers "Always for <stage> at <host>". That
 * covers every later batch of that stage at that address, until it is revoked in Settings › Cloud processing; it is
 * kept on this device with its time and the words the person saw (`standingConsentText`). A changed address is not
 * covered and asks again. It covers only what the stage sends and its words said: RAW originals for edit previews and
 * saves, a small preview (never the RAW) for subject models.
 */
import { endpointHost, stageConsentText, standingConsentText, type ConsentStage } from '../core/processingTarget';
import type { OptionalCloudStage } from './processingSettings';

/** A standing "always" for one stage at one service address. */
export interface StandingConsent {
  stage: ConsentStage;
  endpoint: string;
  atMs: number;
  /** The words the person agreed to. */
  text: string;
  /** What it lets leave the device, from the stage's own words. */
  sends: 'originals' | 'previews';
  version: number;
}

export const STANDING_KEY = 'inflight.processing.standing.v1';
export const STANDING_VERSION = 1;
const SENDS: Readonly<Record<ConsentStage, StandingConsent['sends']>> = { 'develop-half': 'originals', export: 'originals', analyse: 'previews' };

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
const defaultStore = (): Store => (typeof localStorage === 'undefined' ? null : localStorage);

function readStanding(storage: Store): StandingConsent[] {
  try {
    const value = JSON.parse(storage?.getItem(STANDING_KEY) ?? '[]') as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((r): r is StandingConsent => !!r && typeof r === 'object'
      && (r as StandingConsent).version === STANDING_VERSION
      && ['develop-half', 'analyse', 'export'].includes((r as StandingConsent).stage)
      && typeof (r as StandingConsent).endpoint === 'string' && typeof (r as StandingConsent).text === 'string'
      && typeof (r as StandingConsent).atMs === 'number'
      // Never wider than the stage itself sends: a record claiming more is not believed.
      && (r as StandingConsent).sends === SENDS[(r as StandingConsent).stage]);
  } catch { return []; }
}

export interface StageConsentRequest {
  stage: OptionalCloudStage;
  endpoint: string;
  ids: string[];
  bytes: number;
  text: string;
}

export interface StageConsentRecord { stage: OptionalCloudStage; endpoint: string; ids: Set<string>; atMs: number; text: string }

export interface StageConsents {
  /** Whether a standing "always" or a confirmed batch covers this photo at this address. */
  covers(stage: OptionalCloudStage, id: string, endpoint: string): boolean;
  /** The standing "always" for a stage at this address, if any. */
  standing(stage: ConsentStage, endpoint: string): StandingConsent | null;
  /** Every standing "always", for Settings. */
  standingList(): StandingConsent[];
  /** "Always for <stage> at <host>": records it (and confirms the pending batch of that stage, if any). */
  confirmAlways(stage: ConsentStage, endpoint: string, nowMs: number): StandingConsent;
  /** Revoke a stage's standing "always" (every address). Takes effect for the very next photo. */
  revoke(stage: ConsentStage): void;
  /** The photo was declined at this address (not asked again for it). */
  declined(stage: OptionalCloudStage, id: string, endpoint: string): boolean;
  /** Ask for a batch: the photos not already confirmed or declined. Joins a pending request for the same stage and address. */
  ask(stage: OptionalCloudStage, endpoint: string, batch: readonly { id: string; bytes: number }[]): void;
  pending(): StageConsentRequest[];
  confirm(stage: OptionalCloudStage, nowMs: number): StageConsentRecord | null;
  decline(stage: OptionalCloudStage): void;
  records(): StageConsentRecord[];
  subscribe(listener: () => void): () => void;
  reset(): void;
}

export function createStageConsents(storage: Store = defaultStore()): StageConsents {
  const confirmed: StageConsentRecord[] = [];
  let always = readStanding(storage);
  const keep = () => { try { storage?.setItem(STANDING_KEY, JSON.stringify(always)); } catch { /* kept for this window only */ } };
  const refused: { stage: OptionalCloudStage; endpoint: string; ids: Set<string> }[] = [];
  const asking = new Map<OptionalCloudStage, { endpoint: string; items: Map<string, number> }>();
  const listeners = new Set<() => void>();
  let snapshot: StageConsentRequest[] = [];
  const emit = () => {
    snapshot = [...asking.entries()].map(([stage, a]) => {
      const ids = [...a.items.keys()];
      const bytes = [...a.items.values()].reduce((s, b) => s + b, 0);
      return { stage, endpoint: a.endpoint, ids, bytes, text: stageConsentText(stage, ids.length, bytes, endpointHost(a.endpoint)) };
    });
    for (const fn of listeners) { try { fn(); } catch { /* a listener's own error */ } }
  };
  const standing = (stage: ConsentStage, endpoint: string) => always.find((r) => r.stage === stage && r.endpoint === endpoint) ?? null;
  const covers = (stage: OptionalCloudStage, id: string, endpoint: string) =>
    !!standing(stage, endpoint) || confirmed.some((r) => r.stage === stage && r.endpoint === endpoint && r.ids.has(id));
  const declined = (stage: OptionalCloudStage, id: string, endpoint: string) => refused.some((r) => r.stage === stage && r.endpoint === endpoint && r.ids.has(id));
  return {
    covers, declined, standing,
    standingList: () => always.map((r) => ({ ...r })),
    confirmAlways(stage, endpoint, nowMs) {
      const record: StandingConsent = { stage, endpoint, atMs: nowMs, text: standingConsentText(stage, endpointHost(endpoint)), sends: SENDS[stage], version: STANDING_VERSION };
      always = [...always.filter((r) => !(r.stage === stage && r.endpoint === endpoint)), record];
      keep();
      // The batch waiting for this stage at this address is covered now; one for another address still asks.
      if (stage !== 'export' && asking.get(stage)?.endpoint === endpoint) asking.delete(stage);
      emit();
      return { ...record };
    },
    revoke(stage) {
      always = always.filter((r) => r.stage !== stage);
      keep();
      emit();
    },
    ask(stage, endpoint, batch) {
      let a = asking.get(stage);
      // A request for an old address is dropped: the person is asked about the address in force now.
      if (a && a.endpoint !== endpoint) { asking.delete(stage); a = undefined; }
      const fresh = batch.filter((item) => !covers(stage, item.id, endpoint) && !declined(stage, item.id, endpoint) && !a?.items.has(item.id));
      if (!fresh.length) return;
      if (!a) { a = { endpoint, items: new Map() }; asking.set(stage, a); }
      for (const item of fresh) a.items.set(item.id, Math.max(0, item.bytes));
      emit();
    },
    pending: () => snapshot,
    confirm(stage, nowMs) {
      const request = snapshot.find((r) => r.stage === stage);
      if (!request) return null;
      const record: StageConsentRecord = { stage, endpoint: request.endpoint, ids: new Set(request.ids), atMs: nowMs, text: request.text };
      confirmed.push(record);
      asking.delete(stage);
      emit();
      return record;
    },
    decline(stage) {
      const request = snapshot.find((r) => r.stage === stage);
      if (!request) return;
      refused.push({ stage, endpoint: request.endpoint, ids: new Set(request.ids) });
      asking.delete(stage);
      emit();
    },
    records: () => confirmed.map((r) => ({ ...r, ids: new Set(r.ids) })),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    reset() { confirmed.length = 0; refused.length = 0; asking.clear(); always = []; keep(); emit(); },
  };
}

/** The one consent store of this window. */
export const stageConsents = createStageConsents();
