/**
 * Settings › Cloud processing: off by default. A switch, the service's address and, when it needs one, an access token
 * (kept for this window only). "Check service" asks it what it can do and says so in plain words. Every save still asks
 * before anything is sent (share/CloudConfirm.tsx).
 */
import { useState } from 'react';
import { parseProcessingEndpoint } from '../../core/processingTarget';
import { fetchServiceAbout } from '../../providers/processingRunner';
import {
  readProcessingSettings, readProcessingToken, readStageConsents, saveProcessingSettings, saveProcessingToken, saveStageSwitch, type OptionalCloudStage,
} from '../../providers/processingSettings';
import { OfflineBadge } from './HybridStatus';
import { T, say } from './text';

/** The stages besides saves that may use the service, each off until switched on here (hybrid pipeline). */
const STAGE_ROWS: { stage: OptionalCloudStage; label: keyof typeof T; note: keyof typeof T }[] = [
  { stage: 'develop-half', label: 'cloudStageHalf', note: 'cloudStageHalfNote' },
  { stage: 'analyse', label: 'cloudStageModels', note: 'cloudStageModelsNote' },
];

export function CloudSection() {
  const [settings, setSettings] = useState(() => readProcessingSettings());
  const [address, setAddress] = useState(settings.endpoint ?? '');
  const [token, setToken] = useState(() => readProcessingToken() ?? '');
  const [status, setStatus] = useState<string | null>(null);
  const [consents, setConsents] = useState(() => readStageConsents());
  const valid = parseProcessingEndpoint(address);

  const keep = (cloudEnabled: boolean, endpoint: string | null) => setSettings(saveProcessingSettings({ cloudEnabled, endpoint }));
  const check = async () => {
    setStatus('…');
    const about = valid ? await fetchServiceAbout(valid) : null;
    setStatus(about ? say('cloudReady', { count: about.concurrency }) : T.cloudNoAnswer);
  };

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-cloud" data-testid="v3-cloud-settings">
      <h3 id="v3-set-cloud">{T.cloudHeading}</h3>
      <label className="v3-switch-row">
        <input type="checkbox" role="switch" checked={settings.cloudEnabled} disabled={!valid} data-testid="v3-cloud-switch"
          onChange={(event) => keep(event.currentTarget.checked, valid)} />
        <span className="v3-switch-text"><span>{T.cloudSwitch}</span>{!settings.cloudEnabled && <span className="v3-muted">{T.cloudOffNote}</span>}</span>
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
      <OfflineBadge />
      <label className="v3-field">
        <span>{T.cloudAddress}</span>
        <input type="url" inputMode="url" spellCheck={false} autoComplete="off" placeholder="https://" value={address} data-testid="v3-cloud-address"
          onChange={(event) => { const next = event.currentTarget.value; setAddress(next); setStatus(null); keep(settings.cloudEnabled && !!parseProcessingEndpoint(next), parseProcessingEndpoint(next)); }} />
      </label>
      <label className="v3-field">
        <span>{T.cloudToken}</span>
        <input type="password" autoComplete="off" spellCheck={false} value={token} data-testid="v3-cloud-token"
          onChange={(event) => { setToken(event.currentTarget.value); saveProcessingToken(event.currentTarget.value || null); }} />
        <span className="v3-muted">{T.cloudTokenNote}</span>
      </label>
      <button type="button" className="v3-shell-button" disabled={!valid} onClick={() => void check()} data-testid="v3-cloud-check">{T.cloudCheck}</button>
      {status && <p className="v3-muted" role="status" data-testid="v3-cloud-status">{status}</p>}
    </section>
  );
}
