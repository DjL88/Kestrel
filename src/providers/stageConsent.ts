/**
 * Per-batch consent for the background stages of the hybrid pipeline (edit previews of picks, subject models).
 *
 * Settings › Cloud processing › "Also use it for" only makes a stage ELIGIBLE. Nothing of a photo is sent until the
 * person has confirmed a batch that names those photos, their size and the service's address
 * (`stageConsentText`). Until then (and after "Keep on this device") they run on this device. A consent covers exactly
 * the confirmed photos at exactly the confirmed address: a new batch, or a changed address, is asked again. Consents
 * live for this window only.
 */
import { endpointHost, stageConsentText } from '../core/processingTarget';
import type { OptionalCloudStage } from './processingSettings';

export interface StageConsentRequest {
  stage: OptionalCloudStage;
  endpoint: string;
  ids: string[];
  bytes: number;
  text: string;
}

export interface StageConsentRecord { stage: OptionalCloudStage; endpoint: string; ids: Set<string>; atMs: number; text: string }

export interface StageConsents {
  /** Whether a confirmed batch covers this photo at this address. */
  covers(stage: OptionalCloudStage, id: string, endpoint: string): boolean;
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

export function createStageConsents(): StageConsents {
  const confirmed: StageConsentRecord[] = [];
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
  const covers = (stage: OptionalCloudStage, id: string, endpoint: string) => confirmed.some((r) => r.stage === stage && r.endpoint === endpoint && r.ids.has(id));
  const declined = (stage: OptionalCloudStage, id: string, endpoint: string) => refused.some((r) => r.stage === stage && r.endpoint === endpoint && r.ids.has(id));
  return {
    covers, declined,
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
    reset() { confirmed.length = 0; refused.length = 0; asking.clear(); emit(); },
  };
}

/** The one consent store of this window. */
export const stageConsents = createStageConsents();
