/**
 * Settings › Bring your own › Your own AI (BYO AI, PRODUCT-SPEC §5; owner, 2 Dec 2026). Off until the person sets it up.
 *
 * - One or more providers, each with its mark beside its name (never the mark alone), in the person's order: one is used
 *   at a time, the first allowed one. If it says the credit has run out or the key is refused, the next is asked and the
 *   person is told (Second opinion). Nothing else moves a photo to another provider.
 * - Per provider: their own key (a link to where to get one, opened by them), kept in the system keychain in the desktop
 *   app or for this session only elsewhere, and said which; never logged, synced or sent anywhere but that provider.
 * - OpenRouter: or sign in there instead of pasting a key; it makes a key for InFlight (openRouterSignIn.ts).
 * - "Find models" asks the provider's own list with the key (no photo). Models known not to take photos are left out; the
 *   cheapest known to take photos is chosen until the person chooses another; where prices aren't known it says so.
 *   A free tier is shown only where the provider publishes one, with what it costs in privacy.
 * - Sending a preview is each provider's **own** switch, off by default, naming its destination. A changed destination
 *   needs a fresh agreement (`consentFor`).
 * InFlight's invite-only online helper (`inflight`) is not offered in V3.
 */
import { useId, useState } from 'react';
import { BrandIcon } from '../../components/BrandIcon';
import { ShellIcon } from './ShellIcons';
import { AI_REVIEW_CONSENT_VERSION } from '../../core/aiReview';
import { BYO_PROVIDERS, defaultModel, modelChoices, PROVIDER_FACTS, type ByoEntry, type ByoProvider, type ModelChoice } from '../../core/byoAi';
import { ownerSwitchOff } from '../../core/featureSwitches';
import { aiReviewText as A } from '../../i18n/areas/aiReview';
import { consentFor, destinationHost, listAiModels, normalisedOpenAiBaseUrl, staysOnThisComputer, testAiConnection } from '../../providers/aiProviders';
import {
  byoAiSettings, byoKey, moveByoEntry, removeByoEntry, saveByoEntry, useByoEntries, useByoKeyPlace, useByoKeysVersion,
} from '../../providers/byoSettings';
import { OpenRouterSignInError, openRouterSignInOffered, signInToOpenRouter } from '../../providers/openRouterSignIn';
import { aiErrorWords, entryAgreed } from './ownAi';
import { T, say } from './text';

const LOCAL_PRESETS = [
  { name: 'Ollama', url: 'http://localhost:11434/v1', logo: 'ollama' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1', logo: 'lmstudio' },
] as const;

const hostOf = (url: string | null) => { try { return url ? new URL(url).host : ''; } catch { return ''; } };

function ProviderName({ provider }: { provider: ByoProvider }) {
  const facts = PROVIDER_FACTS[provider];
  return (
    <span className="v3-byo-name">
      <span className="v3-source-icon" aria-hidden="true">{facts.logo ? <BrandIcon id={facts.logo} className="v3-source-mark" /> : <ShellIcon name="plug" size={16} />}</span>
      <span>{facts.name}</span>
    </span>
  );
}

export function AiSection() {
  const entries = useByoEntries();
  useByoKeysVersion();
  const keyPlace = useByoKeyPlace();
  const [editing, setEditing] = useState<{ provider: ByoProvider | null; isNew: boolean } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [testing, setTesting] = useState<ByoProvider | null>(null);

  // The owner can switch the second opinion off for everyone: then the section isn't shown.
  if (ownerSwitchOff('own-ai-second-opinion')) return null;

  const left = BYO_PROVIDERS.filter((provider) => !entries.some((entry) => entry.provider === provider));
  const test = async (entry: ByoEntry) => {
    setTesting(entry.provider);
    setStatus(T.ownAiTesting);
    try { await testAiConnection(byoAiSettings(entry)); setStatus(T.ownAiTestOk); } catch (error) { setStatus(aiErrorWords(error)); }
    setTesting(null);
  };

  return (
    <section className="v3-settings-section" aria-labelledby="v3-set-own-ai" data-testid="v3-own-ai">
      <h3 id="v3-set-own-ai">{T.ownAiHeading}</h3>
      <p className="v3-muted">{T.ownAiIntro}</p>

      {entries.length === 0 && !editing && <p className="v3-muted" data-testid="v3-own-ai-off">{T.ownAiNotSetUp}</p>}

      {entries.length > 0 && <>
        <ol className="v3-byo-list" data-testid="v3-own-ai-list">
          {entries.map((entry, index) => {
            const settings = byoAiSettings(entry);
            const host = destinationHost(settings);
            const agreed = entryAgreed(entry);
            const name = PROVIDER_FACTS[entry.provider].name;
            return (
              <li key={entry.provider} className="v3-byo-row" data-testid={`v3-own-ai-row-${entry.provider}`}>
                <p data-testid="v3-own-ai-saved"><strong><ProviderName provider={entry.provider} /></strong>{index === 0 && entries.length > 1 && <span className="v3-muted"> · {T.byoUsedFirst}</span>}</p>
                <p className="v3-muted">{host}{entry.model ? ` · ${entry.model}` : ''}</p>
                <p className="v3-muted" data-testid="v3-own-ai-key-place" data-place={keyPlace}>{keyPlace === 'keychain' ? A.keyKeychain : A.keySession}</p>
                <label className="v3-switch-row">
                  <input type="checkbox" role="switch" checked={agreed} data-testid="v3-own-ai-send" aria-describedby={`v3-own-ai-send-note-${entry.provider}`}
                    onChange={(event) => saveByoEntry({ ...entry, consent: event.currentTarget.checked ? consentFor(AI_REVIEW_CONSENT_VERSION, settings) : null })} />
                  <span className="v3-switch-text">
                    <span>{say('ownAiSendSwitch', { host })}</span>
                    <span className="v3-muted" id={`v3-own-ai-send-note-${entry.provider}`}>
                      {staysOnThisComputer(settings) ? A.consentLocal(host) : A.consentCloud(host)}
                      {agreed ? '' : ` ${T.ownAiSendOff}`}
                    </span>
                  </span>
                  <span className="v3-switch-word" aria-hidden="true">{agreed ? '✓' : ''}</span>
                </label>
                <div className="v3-own-ai-actions">
                  {entries.length > 1 && <>
                    <button type="button" className="v3-shell-button" disabled={index === 0} aria-label={say('byoMoveUp', { name })}
                      onClick={() => moveByoEntry(entry.provider, -1)} data-testid={`v3-own-ai-up-${entry.provider}`}>↑</button>
                    <button type="button" className="v3-shell-button" disabled={index === entries.length - 1} aria-label={say('byoMoveDown', { name })}
                      onClick={() => moveByoEntry(entry.provider, 1)} data-testid={`v3-own-ai-down-${entry.provider}`}>↓</button>
                  </>}
                  <button type="button" className="v3-shell-button" onClick={() => void test(entry)} disabled={testing !== null} aria-busy={testing === entry.provider || undefined} data-testid="v3-own-ai-test">{T.ownAiTest}</button>
                  <button type="button" className="v3-shell-button" onClick={() => { setStatus(null); setEditing({ provider: entry.provider, isNew: false }); }}>{A.change}</button>
                  <button type="button" className="v3-shell-button" data-testid="v3-own-ai-forget"
                    onClick={() => { removeByoEntry(entry.provider); setStatus(A.forgotten); }}>{T.byoRemove}</button>
                </div>
              </li>
            );
          })}
        </ol>
        {entries.length > 1 && <p className="v3-muted" data-testid="v3-own-ai-order-note">{T.byoOrderNote}</p>}
      </>}

      {editing
        ? <ProviderForm key={editing.provider ?? 'choose'} provider={editing.provider} isNew={editing.isNew} entries={entries} left={left}
            onChoose={(provider) => setEditing({ provider, isNew: true })} onDone={() => setEditing(null)} />
        : left.length > 0 && (
          <button type="button" className="v3-shell-button" onClick={() => { setStatus(null); setEditing({ provider: null, isNew: true }); }} data-testid="v3-own-ai-set-up">
            {entries.length ? T.byoAddAnother : T.byoAdd}
          </button>
        )}
      {status && <p className="v3-muted" role="status" data-testid="v3-own-ai-status">{status}</p>}
    </section>
  );
}

function ProviderForm({ provider, isNew, entries, left, onChoose, onDone }: {
  provider: ByoProvider | null; isNew: boolean; entries: readonly ByoEntry[]; left: readonly ByoProvider[];
  onChoose: (provider: ByoProvider) => void; onDone: () => void;
}) {
  const id = useId();
  const keyPlace = useByoKeyPlace();
  const saved = provider ? entries.find((entry) => entry.provider === provider) ?? null : null;
  const [key, setKey] = useState('');
  const [model, setModel] = useState(saved?.model ?? '');
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? LOCAL_PRESETS[0].url);
  const [badUrl, setBadUrl] = useState(false);
  const [choices, setChoices] = useState<ModelChoice[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  if (!provider) {
    // Step one: which provider. Each with its mark and name, and where it is free, what that costs in privacy.
    return (
      <div className="v3-own-ai-form" data-testid="v3-own-ai-form">
        <h4 className="v3-small-heading">{T.byoChooseProvider}</h4>
        <ul className="v3-byo-choices">
          {left.map((option) => (
            <li key={option}>
              <button type="button" className="v3-shell-button v3-byo-choice" onClick={() => onChoose(option)} data-testid={`v3-own-ai-provider-${option}`}>
                <ProviderName provider={option} />
              </button>
            </li>
          ))}
        </ul>
        <div className="v3-own-ai-actions"><button type="button" className="v3-shell-button" onClick={onDone}>{A.cancel}</button></div>
      </div>
    );
  }

  const facts = PROVIDER_FACTS[provider];
  const savedKey = byoKey(provider);
  const keyToUse = key.trim() || savedKey;
  const checkedUrl = (): string | null => {
    if (provider !== 'custom') return null;
    try { return normalisedOpenAiBaseUrl(baseUrl); } catch { setBadUrl(true); return ''; }
  };

  const find = async (withKey = keyToUse) => {
    const address = checkedUrl();
    if (address === '') return;
    setFinding(true);
    setNote(say('byoFinding', { name: facts.name }));
    try {
      const found = modelChoices(provider, await listAiModels(provider, withKey, address ?? undefined));
      setChoices(found);
      const cheapest = defaultModel(found);
      if (!model.trim() && cheapest) setModel(cheapest);
      setNote(!found.length ? say('byoNoModels', { name: facts.name }) : cheapest ? say('byoModelsFound', { count: found.length }) : say('byoModelsFoundNoPrice', { count: found.length, name: facts.name }));
    } catch (error) {
      setChoices(null);
      setNote(aiErrorWords(error));
    }
    setFinding(false);
  };

  const signIn = async () => {
    setSigningIn(true);
    setNote(null);
    try {
      const made = await signInToOpenRouter();
      setKey(made);
      await find(made);
      setNote((now) => `${say('byoSignedIn', { name: facts.name })}${now ? ` ${now}` : ''}`);
    } catch (error) {
      setNote(error instanceof OpenRouterSignInError && error.reason === 'blocked' ? T.byoSignInBlocked : say('byoSignInFailed', { name: facts.name }));
    }
    setSigningIn(false);
  };

  const canSave = !!model.trim() && (!facts.keyNeeded || !!keyToUse) || (provider === 'gemini' && !!keyToUse);
  const save = () => {
    const address = checkedUrl();
    if (address === '') return;
    const next: ByoEntry = { provider, model: model.trim(), ...(address ? { baseUrl: address } : {}), consent: null };
    // The agreement carries over only to exactly the same destination.
    if (saved && consentFor(AI_REVIEW_CONSENT_VERSION, byoAiSettings(saved)) === consentFor(AI_REVIEW_CONSENT_VERSION, byoAiSettings(next))) next.consent = saved.consent;
    saveByoEntry(next, key.trim() ? key : isNew && !savedKey ? '' : undefined);
    onDone();
  };

  return (
    <form className="v3-own-ai-form" data-testid="v3-own-ai-form" onSubmit={(event) => { event.preventDefault(); if (canSave) save(); }}>
      <h4 className="v3-small-heading"><ProviderName provider={provider} /></h4>
      {facts.keyPage && (
        <p className="v3-muted">
          <a href={facts.keyPage} target="_blank" rel="noopener noreferrer" data-testid="v3-own-ai-key-page">{say('byoGetKey', { name: facts.name })}</a>
          {' '}{say('byoGetKeyNote', { host: hostOf(facts.keyPage) })}
        </p>
      )}
      {facts.free && <p className="v3-muted" data-testid="v3-own-ai-free-note">{say('byoFreeNote', { name: facts.name })}</p>}
      {facts.signIn && openRouterSignInOffered() && <>
        <div className="v3-own-ai-actions">
          <button type="button" className="v3-shell-button" onClick={() => void signIn()} disabled={signingIn || finding} aria-busy={signingIn || undefined}
            aria-describedby={`${id}-sign-in-note`} data-testid="v3-own-ai-sign-in">{say('byoSignIn', { name: facts.name })}</button>
        </div>
        <p className="v3-muted" id={`${id}-sign-in-note`}>{say('byoSignInNote', { name: facts.name })}</p>
      </>}
      {provider === 'custom' && <>
        <div role="group" aria-label={A.baseUrl} className="v3-own-ai-presets">
          {LOCAL_PRESETS.map((preset) => (
            <button key={preset.name} type="button" className="v3-shell-button" aria-pressed={baseUrl === preset.url}
              onClick={() => { setBaseUrl(preset.url); setBadUrl(false); }}>
              <BrandIcon id={preset.logo} className="v3-source-mark" /> {preset.name}
            </button>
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
        <span>{facts.keyNeeded ? A.key : A.keyOptional}</span>
        <input type="password" autoComplete="off" spellCheck={false} value={key} data-testid="v3-own-ai-key"
          aria-describedby={`${id}-key-note`} onChange={(event) => setKey(event.currentTarget.value)} />
      </label>
      <p className="v3-muted" id={`${id}-key-note`} data-testid="v3-own-ai-key-place" data-place={keyPlace}>
        {savedKey ? `${T.byoKeyKeep} ` : ''}{keyPlace === 'keychain' ? A.keyKeychain : A.keySession}
      </p>
      <div className="v3-own-ai-actions">
        <button type="button" className="v3-shell-button" onClick={() => void find()} disabled={finding || (facts.keyNeeded && !keyToUse)}
          aria-busy={finding || undefined} data-testid="v3-own-ai-find">{T.byoFindModels}</button>
      </div>
      {note && <p className="v3-muted" role="status" data-testid="v3-own-ai-models-note">{note}</p>}
      {!facts.prices && choices && choices.length > 0 && <p className="v3-muted">{say('byoPricesUnknown', { name: facts.name })}</p>}
      {choices && choices.length > 0 && (
        <fieldset className="v3-byo-models" data-testid="v3-own-ai-models">
          <legend>{A.model}</legend>
          {choices.map((choice) => {
            const words = [choice.vision ? T.byoTakesPhotos : T.byoNotKnownPhotos];
            if (choice.id === defaultModel(choices)) words.push(T.byoCheapest);
            if (choice.free) words.push(T.byoFreeTier);
            return (
              <label key={choice.id} className="v3-byo-model">
                <input type="radio" name={`${id}-model`} value={choice.id} checked={model === choice.id} onChange={() => setModel(choice.id)} />
                <span>{choice.name}{choice.name !== choice.id && <span className="v3-muted"> ({choice.id})</span>}<span className="v3-muted"> · {words.join(' · ')}</span></span>
              </label>
            );
          })}
        </fieldset>
      )}
      <label className="v3-field">
        <span>{A.model}</span>
        <input autoComplete="off" spellCheck={false} value={model} data-testid="v3-own-ai-model" aria-describedby={`${id}-model-note`}
          onChange={(event) => setModel(event.currentTarget.value)} />
      </label>
      <p className="v3-muted" id={`${id}-model-note`}>{provider === 'gemini' ? A.modelAuto : say('byoModelHint', { name: facts.name })}</p>
      <div className="v3-own-ai-actions">
        <button type="submit" className="v3-shell-button" disabled={!canSave} data-testid="v3-own-ai-save">{A.save}</button>
        <button type="button" className="v3-shell-button" onClick={onDone}>{A.cancel}</button>
      </div>
    </form>
  );
}
