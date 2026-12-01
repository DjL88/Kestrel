/**
 * Settings › Your own AI (BYO AI, PRODUCT-SPEC §5). Off until the person sets it up: provider, key, model (and, for an
 * OpenAI-compatible service or a model on this computer, its address). Same settings as V2 (`kestrel.ai.v1` plus the
 * key in the secret store), so one setup serves both.
 *
 * - The key goes to the system keychain in the desktop app, or is kept for this session only elsewhere, and the section
 *   says which (`useAiKeyPlace`).
 * - "Test connection" lists the provider's models; it sends no photo.
 * - Sending a preview is its **own** switch, off by default, naming the destination host and what is sent. A changed
 *   destination needs a fresh agreement (`consentFor`). Nothing else (cloud processing, learning, InFlight's own
 *   helper) counts as this agreement.
 * InFlight's invite-only online helper (`inflight`) is not offered in V3.
 */
import { useId, useState } from 'react';
import { AI_REVIEW_CONSENT_VERSION } from '../../core/aiReview';
import { ownerSwitchOff } from '../../core/featureSwitches';
import { aiReviewText as A } from '../../i18n/areas/aiReview';
import {
  consentFor, DEFAULT_AI_MODEL, destinationHost, normalisedOpenAiBaseUrl, staysOnThisComputer, testAiConnection,
  type AiProviderKind, type AiProviderSettings,
} from '../../providers/aiProviders';
import { forgetAiSettings, saveAiSettings, useAiKeyPlace, useAiSettings } from '../../providers/aiSettings';
import { aiErrorWords, previewAgreed, V3_AI_KINDS, v3AiSettings } from './ownAi';
import { T, say } from './text';

const LOCAL_PRESETS = [
  { name: 'Ollama', url: 'http://localhost:11434/v1' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1' },
] as const;

export function AiSection() {
  const saved = v3AiSettings(useAiSettings());
  const keyPlace = useAiKeyPlace();
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<AiProviderKind>(saved?.kind ?? 'openai');
  const [key, setKey] = useState('');
  const [model, setModel] = useState(saved?.model ?? DEFAULT_AI_MODEL.openai);
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? LOCAL_PRESETS[0].url);
  const [badUrl, setBadUrl] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  // The owner can switch the second opinion off for everyone: then the section isn't shown.
  if (ownerSwitchOff('own-ai-second-opinion')) return null;

  const startEditing = () => {
    setKind(saved?.kind ?? 'openai');
    setKey(saved?.key ?? '');
    setModel(saved?.model ?? DEFAULT_AI_MODEL.openai);
    setBaseUrl(saved?.baseUrl ?? LOCAL_PRESETS[0].url);
    setBadUrl(false);
    setStatus(null);
    setEditing(true);
  };

  const save = () => {
    let checkedUrl = baseUrl.trim();
    if (kind === 'openai') {
      try { checkedUrl = normalisedOpenAiBaseUrl(checkedUrl); } catch { setBadUrl(true); return; }
    }
    const next: AiProviderSettings = { kind, key: key.trim(), model: model.trim(), ...(kind === 'openai' ? { baseUrl: checkedUrl } : {}), consent: null };
    // The agreement carries over only to exactly the same destination.
    if (saved && consentFor(AI_REVIEW_CONSENT_VERSION, saved) === consentFor(AI_REVIEW_CONSENT_VERSION, next)) next.consent = saved.consent;
    saveAiSettings(next);
    setEditing(false);
    setStatus(null);
  };

  const test = async () => {
    if (!saved) return;
    setTesting(true);
    setStatus(T.ownAiTesting);
    try { await testAiConnection(saved); setStatus(T.ownAiTestOk); } catch (error) { setStatus(aiErrorWords(error)); }
    setTesting(false);
  };

  const canSave = !(((kind === 'gemini' || kind === 'anthropic') && !key.trim()) || (kind === 'openai' && !model.trim()));
  const agreed = previewAgreed(saved);

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-own-ai" data-testid="v3-own-ai">
      <h3 id="v3-set-own-ai">{T.ownAiHeading}</h3>
      <p className="v3-muted">{T.ownAiIntro}</p>

      {!saved && !editing && <>
        <p className="v3-muted" data-testid="v3-own-ai-off">{T.ownAiNotSetUp}</p>
        <button type="button" className="v3-shell-button" onClick={startEditing} data-testid="v3-own-ai-set-up">{A.setUp}</button>
      </>}

      {editing && (
        <form className="v3-own-ai-form" data-testid="v3-own-ai-form" onSubmit={(event) => { event.preventDefault(); if (canSave) save(); }}>
          <label className="v3-field">
            <span>{A.provider}</span>
            <select value={kind} data-testid="v3-own-ai-kind" onChange={(event) => {
              const next = event.currentTarget.value as AiProviderKind;
              setKind(next); setModel(DEFAULT_AI_MODEL[next]); setBadUrl(false);
            }}>
              {V3_AI_KINDS.map((option) => <option key={option} value={option}>{A.providers[option]}</option>)}
            </select>
          </label>
          {kind === 'openai' && <>
            <div role="group" aria-label={A.baseUrl} className="v3-own-ai-presets">
              {LOCAL_PRESETS.map((preset) => (
                <button key={preset.name} type="button" className="v3-shell-button" aria-pressed={baseUrl === preset.url}
                  onClick={() => { setBaseUrl(preset.url); setBadUrl(false); }}>{preset.name}</button>
              ))}
            </div>
            <label className="v3-field">
              <span>{A.baseUrl}</span>
              <input type="url" inputMode="url" autoComplete="off" spellCheck={false} value={baseUrl} data-testid="v3-own-ai-url"
                aria-invalid={badUrl} aria-describedby={`${id}-url-note`}
                onChange={(event) => { setBaseUrl(event.currentTarget.value); setBadUrl(false); }} />
            </label>
            <p className="v3-muted" id={`${id}-url-note`} role={badUrl ? 'alert' : undefined}>{badUrl ? A.invalidBaseUrl : A.baseUrlHint}</p>
          </>}
          <label className="v3-field">
            <span>{kind === 'openai' ? A.keyOptional : A.key}</span>
            <input type="password" autoComplete="off" spellCheck={false} value={key} data-testid="v3-own-ai-key"
              aria-describedby={`${id}-key-note`} onChange={(event) => setKey(event.currentTarget.value)} />
          </label>
          <p className="v3-muted" id={`${id}-key-note`} data-testid="v3-own-ai-key-place" data-place={keyPlace}>
            {keyPlace === 'keychain' ? A.keyKeychain : A.keySession}
          </p>
          <label className="v3-field">
            <span>{A.model}</span>
            <input autoComplete="off" spellCheck={false} value={model} data-testid="v3-own-ai-model" aria-describedby={`${id}-model-note`}
              onChange={(event) => setModel(event.currentTarget.value)} />
          </label>
          <p className="v3-muted" id={`${id}-model-note`}>{kind === 'gemini' ? A.modelAuto : A.modelNeeded}</p>
          <div className="v3-own-ai-actions">
            <button type="submit" className="v3-shell-button" disabled={!canSave} data-testid="v3-own-ai-save">{A.save}</button>
            <button type="button" className="v3-shell-button" onClick={() => setEditing(false)}>{A.cancel}</button>
          </div>
        </form>
      )}

      {saved && !editing && <>
        <p data-testid="v3-own-ai-saved"><strong>{A.providers[saved.kind]}</strong></p>
        <p className="v3-muted">{destinationHost(saved)}{saved.model ? ` · ${saved.model}` : ''}</p>
        <p className="v3-muted" data-testid="v3-own-ai-key-place" data-place={keyPlace}>{keyPlace === 'keychain' ? A.keyKeychain : A.keySession}</p>
        <label className="v3-switch-row">
          <input type="checkbox" role="switch" checked={agreed} data-testid="v3-own-ai-send" aria-describedby={`${id}-send-note`}
            onChange={(event) => saveAiSettings({ ...saved, consent: event.currentTarget.checked ? consentFor(AI_REVIEW_CONSENT_VERSION, saved) : null })} />
          <span className="v3-switch-text">
            <span>{say('ownAiSendSwitch', { host: destinationHost(saved) })}</span>
            <span className="v3-muted" id={`${id}-send-note`}>
              {staysOnThisComputer(saved) ? A.consentLocal(destinationHost(saved)) : A.consentCloud(destinationHost(saved))}
              {agreed ? '' : ` ${T.ownAiSendOff}`}
            </span>
          </span>
          <span className="v3-switch-word" aria-hidden="true">{agreed ? '✓' : ''}</span>
        </label>
        <div className="v3-own-ai-actions">
          <button type="button" className="v3-shell-button" onClick={() => void test()} disabled={testing} aria-busy={testing || undefined} data-testid="v3-own-ai-test">{T.ownAiTest}</button>
          <button type="button" className="v3-shell-button" onClick={startEditing}>{A.change}</button>
          <button type="button" className="v3-shell-button" data-testid="v3-own-ai-forget"
            onClick={() => { forgetAiSettings(); setStatus(A.forgotten); }}>{A.forget}</button>
        </div>
      </>}
      {status && <p className="v3-muted" role="status" data-testid="v3-own-ai-status">{status}</p>}
    </section>
  );
}
