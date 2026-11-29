import { judgePendingOriginal, type PendingObservation, type PendingOutcome } from '../../core/pendingFingerprint';
import type { ImportIdentity } from '../../core/types';

/** How one photo's check ended. `unreadable`: the file could not be read here, so the photo stays unchecked. */
export type CheckResult = 'checked' | 'changed' | 'unreadable' | 'not-pending';

export interface OriginalChecks {
  /**
   * Check this original now (Quick add's ensureFingerprint): export, Auto and the cull call it for the photos they need,
   * so those go ahead of the background job's order. A check already running for it is shared, never read twice.
   */
  ensure(stableKey: string): Promise<CheckResult>;
  /** A whole read elsewhere (opening the photo) already fingerprinted this original: accept it without reading again. */
  offer(stableKey: string, identity: ImportIdentity, sha256: string): void;
  /** A read of this original is going on now. */
  isRunning(stableKey: string): boolean;
}

export interface OriginalCheckDeps {
  /** The photo's identity as it was added, while it is still pending in the open project; null otherwise. */
  pendingFor(stableKey: string): ImportIdentity | null;
  /** Read the original once, whole (null: nothing to read on this device). */
  observe(stableKey: string): Promise<PendingObservation | null>;
  /** Write the outcome to the project (and the provider). Called once per finished check. */
  apply(stableKey: string, identity: ImportIdentity, outcome: PendingOutcome): void;
  /** A read of this original starts (so the tile says it is being checked again). */
  started?(stableKey: string): void;
  /** How a read ended, whoever asked for it. */
  settled?(stableKey: string, result: CheckResult): void;
}

const same = (a: ImportIdentity, b: ImportIdentity) => a.size === b.size && a.lastModified === b.lastModified && a.headSha256 === b.headSha256;

export function createOriginalChecks(deps: OriginalCheckDeps): OriginalChecks {
  const running = new Map<string, Promise<CheckResult>>();
  const ensure = (stableKey: string): Promise<CheckResult> => {
    const found = running.get(stableKey);
    if (found) return found;
    const identity = deps.pendingFor(stableKey);
    if (!identity) return Promise.resolve('not-pending');
    deps.started?.(stableKey);
    const work = (async (): Promise<CheckResult> => {
      let seen: PendingObservation | null;
      try { seen = await deps.observe(stableKey); } catch { return 'unreadable'; }
      if (!seen) return 'unreadable';
      // The photo may have been checked by a whole read elsewhere, removed or replaced while this one read the file.
      const now = deps.pendingFor(stableKey);
      if (!now || !same(now, identity)) return 'not-pending';
      const outcome = judgePendingOriginal(identity, seen);
      deps.apply(stableKey, identity, outcome);
      return outcome.kind;
    })().finally(() => { running.delete(stableKey); }).then((result) => { deps.settled?.(stableKey, result); return result; });
    running.set(stableKey, work);
    return work;
  };
  return {
    ensure,
    isRunning: (stableKey) => running.has(stableKey),
    offer(stableKey, identity, sha256) {
      const now = deps.pendingFor(stableKey);
      if (!now || !same(now, identity)) return;
      // The reader that read it whole has already checked size, time and first bytes against what was added.
      const outcome = judgePendingOriginal(identity, {
        size: identity.size, lastModified: identity.lastModified, headSha256: identity.headSha256, sha256,
        sizeAfter: identity.size, lastModifiedAfter: identity.lastModified,
      });
      if (outcome.kind === 'checked') deps.apply(stableKey, identity, outcome);
    },
  };
}
