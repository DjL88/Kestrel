/**
 * Settings › Cloud processing: off by default. In a plain browser it first says, in plain words, that the installed app
 * is faster on this computer (with a link to it), and that cloud processing can help a browser with big batches. The service's address first, then the switch (it says what it needs
 * while it cannot be switched on), and, when the service needs one, an access token (kept for this window only).
 * The address is checked when the person leaves the field, never while they type; if an address that no longer works
 * switches cloud off, the section says so. "Check service" asks it what it can do. Every save still asks before
 * anything is sent (share/CloudConfirm.tsx).
 */
import { useState, useSyncExternalStore } from 'react';
import { endpointHost, parseProcessingEndpoint, serviceLanes, type ConsentStage } from '../../core/processingTarget';
import { stageConsents } from '../../providers/stageConsent';
import { fetchServiceAbout } from '../../providers/processingRunner';
import {
  readProcessingSettings, readProcessingToken, readStageConsents, saveProcessingSettings, saveProcessingToken, saveStageSwitch, type OptionalCloudStage,
} from '../../providers/processingSettings';
import { OfflineBadge } from './HybridStatus';
import { T, say } from './text';
import { appDateString } from './displayFormat';
import { currentRuntime } from '../../core/runtimeStoragePolicy';
import { publicSiteUrl } from '../../core/publicSite';
import type { AppRuntime } from '../../core/cloudOffer';

/** The stages besides saves that may use the service, each off until switched on here (hybrid pipeline). */
const STAGE_ROWS: { stage: OptionalCloudStage; label: keyof typeof T; note: keyof typeof T }[] = [
  { stage: 'develop-half', label: 'cloudStageHalf', note: 'cloudStageHalfNote' },
  { stage: 'analyse', label: 'cloudStageModels', note: 'cloudStageModelsNote' },
];

const ALWAYS_WORD: Record<ConsentStage, 'stageDevelopHalf' | 'stageAnalyse' | 'stageExport'> = {
  'develop-half': 'stageDevelopHalf', analyse: 'stageAnalyse', export: 'stageExport',
};
const subscribeStanding = (fn: () => void) => stageConsents.subscribe(fn);
let standingKey = '';
let standingRows: ReturnType<typeof stageConsents.standingList> = [];
const standingNow = () => {
  const rows = stageConsents.standingList();
  const key = JSON.stringify(rows.map((r) => [r.stage, r.endpoint, r.atMs]));
  if (key !== standingKey) { standingKey = key; standingRows = rows; }
  return standingRows;
};

/**
 * Settings › Cloud processing › Always: every standing "always" in plain words (stage, address, since when) with a
 * one-tap Revoke each. Revoking takes effect for the very next photo; nothing more of that stage is sent until asked.
 */
function AlwaysList() {
  const rows = useSyncExternalStore(subscribeStanding, standingNow, standingNow);
  return (
    <div className="v3-cloud-always" data-testid="v3-cloud-always-list">
      <h4 className="v3-small-heading">{T.cloudAlwaysHeading}</h4>
      {rows.length === 0 ? <p className="v3-muted">{T.cloudAlwaysNone}</p> : (
        <ul className="v3-plain-list">
          {rows.map((r) => (
            <li key={`${r.stage}|${r.endpoint}`} className="v3-row" data-stage={r.stage}>
              <span title={r.text}>{say('cloudAlwaysRow', { stage: T[ALWAYS_WORD[r.stage]], host: endpointHost(r.endpoint), date: appDateString(r.atMs) })}</span>
              <button type="button" className="v3-shell-button" data-testid={`v3-cloud-revoke-${r.stage}`} onClick={() => stageConsents.revoke(r.stage)}>{T.cloudRevoke}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Where the installed apps are offered (the public site's install page). */
export const DESKTOP_APP_URL = publicSiteUrl('/install');

export function CloudSection({ runtime = currentRuntime() }: { runtime?: AppRuntime } = {}) {
  const [settings, setSettings] = useState(() => readProcessingSettings());
  const [address, setAddress] = useState(settings.endpoint ?? '');
  const [token, setToken] = useState(() => readProcessingToken() ?? '');
  const [status, setStatus] = useState<string | null>(null);
  const [consents, setConsents] = useState(() => readStageConsents());
  /** Said when leaving the field turned cloud off because the address no longer works. */
  const [switchedOff, setSwitchedOff] = useState(false);
  const saved = settings.endpoint;

  const keep = (cloudEnabled: boolean, endpoint: string | null) => setSettings(saveProcessingSettings({ cloudEnabled, endpoint }));
  /** Leaving the address field: keep a valid address; an invalid one switches cloud off, and says so. */
  const commit = () => {
    const valid = parseProcessingEndpoint(address);
    if (valid === saved) return;
    if (!valid && settings.cloudEnabled) setSwitchedOff(true);
    if (valid) setSwitchedOff(false);
    keep(settings.cloudEnabled && !!valid, valid);
    setStatus(null);
  };
  const check = async () => {
    setStatus(T.cloudChecking);
    const about = saved ? await fetchServiceAbout(saved) : null;
    setStatus(!about ? T.cloudNoAnswer : serviceLanes(about) === 1 ? T.cloudReadyOne : say('cloudReady', { count: serviceLanes(about) }));
  };

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-cloud" data-testid="v3-cloud-settings">
      <h3 id="v3-set-cloud">{T.cloudHeading}</h3>
      {runtime === 'browser' && (
        <p className="v3-muted" data-testid="v3-cloud-web-note">
          {T.cloudWebNote}{' '}
          <a href={DESKTOP_APP_URL} target="_blank" rel="noopener noreferrer" data-testid="v3-cloud-get-app">{T.cloudWebGetApp}</a>
        </p>
      )}
      <label className="v3-field">
        <span>{T.cloudAddress}</span>
        <input type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://" value={address} data-testid="v3-cloud-address"
          onChange={(event) => setAddress(event.currentTarget.value)} onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') commit(); }} />
      </label>
      {switchedOff && <p className="v3-muted" role="status" data-testid="v3-cloud-switched-off">{T.cloudSwitchedOff}</p>}
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={settings.cloudEnabled} disabled={!saved} data-testid="v3-cloud-switch"
          aria-describedby="v3-cloud-switch-note" onChange={(event) => { setSwitchedOff(false); keep(event.currentTarget.checked, saved); }} />
        <span className="v3-switch-text">
          <span>{T.cloudSwitch}</span>
          <span className="v3-muted" id="v3-cloud-switch-note">{!saved ? T.cloudNeedsAddress : !settings.cloudEnabled ? T.cloudOffNote : ''}</span>
        </span>
        <span className="v3-switch-word" aria-hidden="true">{settings.cloudEnabled ? '✓' : ''}</span>
      </label>
      <fieldset className="v3-cloud-stages" disabled={!settings.cloudEnabled} data-testid="v3-cloud-stages">
        <legend className="v3-small-heading">{T.cloudStagesHeading}</legend>
        {STAGE_ROWS.map((row) => {
          const on = settings.cloudEnabled && !!consents.on[row.stage];
          return (
            <label key={row.stage} className="v3-switch-row">
              <input type="checkbox" role="switch" checked={on} data-testid={`v3-cloud-stage-${row.stage}`}
                onChange={(event) => setConsents(saveStageSwitch(row.stage, event.currentTarget.checked, Date.now()))} />
              <span className="v3-switch-text"><span>{T[row.label]}</span><span className="v3-muted">{T[row.note]}</span></span>
              <span className="v3-switch-word" aria-hidden="true">{on ? '✓' : ''}</span>
            </label>
          );
        })}
        <p className="v3-muted">{T.cloudStageLocal}</p>
      </fieldset>
      <AlwaysList />
      <OfflineBadge />
      <label className="v3-field">
        <span>{T.cloudToken}</span>
        <input type="password" autoComplete="off" spellCheck={false} value={token} data-testid="v3-cloud-token"
          onChange={(event) => { setToken(event.currentTarget.value); saveProcessingToken(event.currentTarget.value || null); }} />
        <span className="v3-muted">{T.cloudTokenNote}</span>
      </label>
      <button type="button" className="v3-shell-button" disabled={!saved} onClick={() => void check()} data-testid="v3-cloud-check">{T.cloudCheck}</button>
      {status && <p className="v3-muted" role="status" aria-live="polite" data-testid="v3-cloud-status">{status}</p>}
    </section>
  );
}
