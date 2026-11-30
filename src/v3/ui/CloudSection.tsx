/**
 * Settings › Cloud processing: off by default. A switch, the service's address and, when it needs one, an access token
 * (kept for this window only). "Check service" asks it what it can do and says so in plain words. Every save still asks
 * before anything is sent (share/CloudConfirm.tsx). Analysing photos in the cloud (the subject models on small previews,
 * src/providers/cloudAnalyse.ts) is confirmed separately here, for this window and this address only.
 */
import { useState } from 'react';
import { parseProcessingEndpoint } from '../../core/processingTarget';
import { fetchServiceAbout } from '../../providers/processingRunner';
import { cloudAnalyseConfirmedFor, confirmCloudAnalyse, stopCloudAnalyse } from '../../providers/cloudAnalyse';
import { readProcessingSettings, readProcessingToken, saveProcessingSettings, saveProcessingToken } from '../../providers/processingSettings';
import { T, say } from './text';

export function CloudSection() {
  const [settings, setSettings] = useState(() => readProcessingSettings());
  const [address, setAddress] = useState(settings.endpoint ?? '');
  const [token, setToken] = useState(() => readProcessingToken() ?? '');
  const [status, setStatus] = useState<string | null>(null);
  const valid = parseProcessingEndpoint(address);
  const [analyse, setAnalyse] = useState<'off' | 'asking' | 'on'>(() => (cloudAnalyseConfirmedFor() && cloudAnalyseConfirmedFor() === settings.endpoint ? 'on' : 'off'));
  const analyseOn = analyse === 'on' && settings.cloudEnabled && !!valid && cloudAnalyseConfirmedFor() === valid;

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
      {settings.cloudEnabled && valid && (analyseOn ? (
        <div className="v3-field" data-testid="v3-cloud-analyse">
          <p className="v3-muted" role="status">{T.analyseOn}</p>
          <button type="button" className="v3-shell-button" data-testid="v3-cloud-analyse-stop" onClick={() => { stopCloudAnalyse(); setAnalyse('off'); }}>{T.analyseStop}</button>
        </div>
      ) : analyse === 'asking' ? (
        <div className="v3-field" role="group" aria-label={T.analyseStart} data-testid="v3-cloud-analyse">
          <p>{say('analyseConfirm', { host: valid })}</p>
          <button type="button" className="v3-shell-button" data-testid="v3-cloud-analyse-yes" onClick={() => { confirmCloudAnalyse(valid); setAnalyse('on'); }}>{T.analyseYes}</button>
          <button type="button" className="v3-shell-button" onClick={() => setAnalyse('off')}>{T.cancel}</button>
        </div>
      ) : (
        <button type="button" className="v3-shell-button" data-testid="v3-cloud-analyse-start" onClick={() => setAnalyse('asking')}>{T.analyseStart}</button>
      ))}
    </section>
  );
}
