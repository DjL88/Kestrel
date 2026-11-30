/**
 * The hybrid pipeline in the shell: the offline badge (words and an icon, never colour alone) and, in Jobs, where each
 * stage's work ran ("Edit previews: 12 in the cloud, 4 on this device — connection lost"). Shown only once cloud
 * processing is on or something has run; with it off (the default) nothing here appears.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { FallbackReason, PipelineStage, StageTally } from '../../core/processingTarget';
import { sharedConnectivity, type ConnectivitySnapshot } from '../../providers/connectivity';
import { hybridLedger } from '../../providers/hybridPipeline';
import { readProcessingSettings } from '../../providers/processingSettings';
import { T, say } from './text';

const STAGE_WORD: Record<PipelineStage, keyof typeof T> = {
  measure: 'stageMeasure', cull: 'stageCull', 'develop-half': 'stageDevelopHalf', 'develop-full': 'stageDevelopFull', analyse: 'stageAnalyse', export: 'stageExport',
};
export const WHY_WORD: Record<FallbackReason, keyof typeof T> = {
  offline: 'hybridWhyOffline', timeout: 'hybridWhyTimeout', refused: 'hybridWhyRefused', error: 'hybridWhyError', 'switched-off': 'hybridWhySwitchedOff',
};

export function stageLine(tally: StageTally): string {
  const line = say('hybridLine', { stage: T[STAGE_WORD[tally.stage]], cloud: tally.cloud, device: tally.device });
  return tally.fellBack && tally.lastFallback ? say('hybridWithReason', { line, why: T[WHY_WORD[tally.lastFallback]] }) : line;
}

/** The connection as the router sees it, kept current; null while cloud processing is off. */
export function useCloudConnection(): ConnectivitySnapshot | null {
  const settings = readProcessingSettings();
  const on = settings.cloudEnabled && !!settings.endpoint;
  const [state, setState] = useState<ConnectivitySnapshot | null>(null);
  useEffect(() => {
    if (!on) { setState(null); return undefined; }
    const link = sharedConnectivity(() => readProcessingSettings().endpoint);
    setState(link.snapshot());
    const stop = link.subscribe(setState);
    if (link.snapshot().service === 'unknown') void link.probe().then(setState);
    return () => { stop(); };
  }, [on, settings.endpoint]);
  return on ? state : null;
}

/** "Offline: working on this device", or nothing. */
export function OfflineBadge() {
  const state = useCloudConnection();
  if (!state || (state.online && state.service !== 'unreachable')) return null;
  return (
    <p className="v3-badge-line" role="status" data-testid="v3-cloud-offline">
      <span aria-hidden="true">⊘</span> {T.cloudOfflineBadge}
    </p>
  );
}

const subscribeLedger = (fn: () => void) => hybridLedger.subscribe(fn);
let lastKey = '';
let lastTallies: StageTally[] = [];
const ledgerSnapshot = () => {
  const now = hybridLedger.tallies();
  const key = JSON.stringify(now);
  if (key !== lastKey) { lastKey = key; lastTallies = now; }
  return lastTallies;
};

/** Jobs › Where work ran: one line per stage that ran anything. */
export function HybridPlaces() {
  const tallies = useSyncExternalStore(subscribeLedger, ledgerSnapshot, ledgerSnapshot);
  if (!tallies.length) return <OfflineBadge />;
  return (
    <section className="v3-hybrid-places" aria-labelledby="v3-hybrid-heading" data-testid="v3-hybrid-places">
      <h3 id="v3-hybrid-heading" className="v3-small-heading">{T.hybridHeading}</h3>
      <OfflineBadge />
      <ul>{tallies.map((tally) => <li key={tally.stage} data-stage={tally.stage}>{stageLine(tally)}</li>)}</ul>
    </section>
  );
}
