/**
 * The person's own AI, for a second opinion on colour and light: their own Google Gemini, Anthropic or
 * OpenAI-compatible key, or a model running on their own computer (Ollama, LM Studio). Nothing is sent until
 * they have chosen a provider, entered its details and agreed to send a small preview there
 * (`AI_REVIEW_CONSENT_VERSION`); the preview carries no location, camera details or file name.
 *
 * Keys are kept on this device only: in the system keychain in the desktop app, otherwise for this session only
 * (`secretStore.ts`). They are never put in a project backup.
 *
 * Google Vertex AI was removed (21 Nov 2026): its standard endpoint (`aiplatform.googleapis.com`) rejects a
 * plain API key outright and needs a Google Cloud OAuth2 access token instead, which this hand-built request
 * never supplied - a person who set it up with a normal Vertex key would always have got a 401. Plain Gemini
 * (`generativelanguage.googleapis.com`), which only ever needed an API key, covers the same models.
 */
import { ownerSwitchOff } from '../core/featureSwitches';
import { AI_REVIEW_SCHEMA, parseAiReview, type AiReview } from '../core/aiReview';
import { offeredProviderKinds } from '../core/onlineHelperAccess';
import { isDesktopApp } from './desktopShell';
import { parseControlPlaneUrl } from '../core/licenceOnline';
import { modelListRequest, parseModelList, PROVIDER_FACTS, type ByoProvider, type LiveModel } from '../core/byoAi';

/**
 * The desktop app's own HTTP client has no cross-origin limits, so a model on this computer (Ollama, LM Studio) answers
 * without the person changing its CORS settings. Its scope allows only HTTPS and localhost (`capabilities/default.json`).
 */
async function defaultFetch(): Promise<typeof fetch> {
  if (isDesktopApp()) return (await import('@tauri-apps/plugin-http')).fetch as typeof fetch;
  return (input, init) => fetch(input, init);
}

export type AiProviderKind = 'gemini' | 'anthropic' | 'openai' | 'inflight';
/**
 * `inflight` is InFlight's own Gemini through the control plane (`/v1/ai/suggest`), offered only to accounts an admin has
 * given a plan with managed AI (invited testers); the server checks the plan, allowance, kill switch and the account's
 * Gemini consent on every request. Everyone else brings their own provider.
 */
export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = ['openai', 'gemini', 'anthropic', 'inflight'];
const CONTROL_PLANE = parseControlPlaneUrl(import.meta.env?.VITE_KESTREL_CONTROL_PLANE_URL);
/**
 * The kinds to offer: InFlight's own online helper only when the server (this build's control plane) says it is
 * available to this account right now (invite-only, switch on, online: `useOnlineHelperShown`). Otherwise it is not
 * offered at all.
 */
export const availableAiProviderKinds = (helperShown = false): AiProviderKind[] =>
  offeredProviderKinds(AI_PROVIDER_KINDS, helperShown, 'inflight');

export interface AiProviderSettings {
  kind: AiProviderKind;
  /** Optional for an OpenAI-compatible model on this computer (Ollama, LM Studio). */
  key: string;
  /** The model's id; for Gemini it is chosen automatically when left empty. */
  model: string;
  /** OpenAI-compatible only: the API's base address, e.g. http://localhost:11434/v1 for Ollama. */
  baseUrl?: string;
  /** The consent version and destination host agreed to, e.g. "review-1@api.anthropic.com". */
  consent: string | null;
}

export const DEFAULT_AI_MODEL: Record<AiProviderKind, string> = {
  gemini: '',
  anthropic: 'claude-opus-5-5',
  openai: '',
  inflight: '',
};

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta';
export const AI_REQUEST_TIMEOUT_MS = 45_000;

export class AiReviewError extends Error {
  constructor(readonly reason: 'setup' | 'key' | 'credit' | 'offline' | 'timeout' | 'refused' | 'unreadable' | 'notInvited' | 'signIn' | 'switchedOff' | 'other', message = '') {
    super(message);
    this.name = 'AiReviewError';
  }
}

/**
 * Canonical base for an OpenAI-compatible provider. Remote previews and
 * bearer keys require HTTPS; plain HTTP is permitted only for localhost.
 * Reject credentials, query strings and fragments in the API base address.
 */
export function normalisedOpenAiBaseUrl(raw: string): string {
  let url: URL;
  try { url = new URL(raw.trim()); }
  catch { throw new AiReviewError('setup', 'Enter a complete AI address, such as http://localhost:11434/v1.'); }
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.username || url.password || url.search || url.hash) {
    throw new AiReviewError('setup', 'Use HTTPS for a remote AI or http://localhost for a model on this computer. Do not put keys in the address.');
  }
  return url.href.replace(/\/+$/, '');
}

/** Where a preview goes, said by host name in the consent text and recorded with the consent. */
export function destinationHost(settings: Pick<AiProviderSettings, 'kind' | 'baseUrl'>): string {
  if (settings.kind === 'gemini') return 'generativelanguage.googleapis.com';
  if (settings.kind === 'anthropic') return 'api.anthropic.com';
  if (settings.kind === 'inflight') { try { return new URL(CONTROL_PLANE ?? '').host || 'unknown'; } catch { return 'unknown'; } }
  try { return new URL(normalisedOpenAiBaseUrl(settings.baseUrl ?? '')).host || 'unknown'; } catch { return 'unknown'; }
}

/** True when the preview never leaves this computer (an OpenAI-compatible model on localhost). */
export function staysOnThisComputer(settings: Pick<AiProviderSettings, 'kind' | 'baseUrl'>): boolean {
  if (settings.kind !== 'openai') return false;
  try {
    const host = new URL(normalisedOpenAiBaseUrl(settings.baseUrl ?? '')).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch { return false; }
}

export function consentFor(version: string, settings: Pick<AiProviderSettings, 'kind' | 'baseUrl'>): string {
  if (settings.kind === 'openai') {
    // A changed host, API path or transport requires fresh photo-upload consent.
    // Invalid legacy addresses must not crash the Settings screen.
    try { return `${version}@${normalisedOpenAiBaseUrl(settings.baseUrl ?? '')}`; }
    catch { return `${version}@invalid-endpoint`; }
  }
  return `${version}@${destinationHost(settings)}`;
}

/** The HTTP request for Gemini and OpenAI-compatible providers. Pure, so it can be tested. */
export function buildAiRequest(settings: AiProviderSettings, prompt: string, jpegBase64: string): { url: string; init: RequestInit } {
  const json = { 'content-type': 'application/json' };
  if (settings.kind === 'gemini') {
    const model = settings.model.replace(/^models\//, '');
    const url = `${GEMINI}/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: jpegBase64 } }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
    };
    return { url, init: { method: 'POST', headers: { ...json, 'x-goog-api-key': settings.key }, body: JSON.stringify(body) } };
  }
  if (settings.kind === 'openai') {
    const base = normalisedOpenAiBaseUrl(settings.baseUrl ?? '');
    const body = {
      model: settings.model,
      messages: [{ role: 'user', content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
      ] }],
      response_format: { type: 'json_schema', json_schema: { name: 'colour_review', schema: AI_REVIEW_SCHEMA } },
    };
    const headers: Record<string, string> = { ...json };
    if (settings.key.trim()) headers.authorization = `Bearer ${settings.key.trim()}`;
    return { url: `${base}/chat/completions`, init: { method: 'POST', headers, body: JSON.stringify(body) } };
  }
  throw new AiReviewError('setup', 'Claude uses the Anthropic SDK, not a hand-built request.');
}

/**
 * True when a provider says the account has no credit or quota left (so the person's next provider may be asked): HTTP 402
 * (Anthropic's billing_error, OpenRouter, Mistral), OpenAI's 429 `insufficient_quota`, or Gemini's 429 RESOURCE_EXHAUSTED.
 * A plain rate limit (429 without those) is not: the same provider answers again in a moment.
 */
export function noCreditLeft(status: number, body: unknown): boolean {
  if (status === 402) return true;
  if (status !== 429) return false;
  const error = (body as { error?: { code?: unknown; status?: unknown; type?: unknown } } | null)?.error;
  return error?.code === 'insufficient_quota' || error?.type === 'insufficient_quota' || error?.status === 'RESOURCE_EXHAUSTED';
}

/** The answer text from a Gemini or OpenAI-compatible reply, or null. */
export function readAiAnswer(kind: AiProviderKind, body: unknown): string | null {
  const record = body as Record<string, unknown> | null;
  if (!record || typeof record !== 'object') return null;
  if (kind === 'gemini') {
    const candidate = (record.candidates as { content?: { parts?: { text?: string }[] }; finishReason?: string }[] | undefined)?.[0];
    if (candidate?.finishReason === 'SAFETY' || candidate?.finishReason === 'PROHIBITED_CONTENT') throw new AiReviewError('refused');
    const text = candidate?.content?.parts?.map((part) => part.text ?? '').join('');
    return text || null;
  }
  const choice = (record.choices as { message?: { content?: unknown; refusal?: unknown } }[] | undefined)?.[0];
  if (choice?.message?.refusal) throw new AiReviewError('refused');
  return typeof choice?.message?.content === 'string' ? choice.message.content : null;
}

async function send(url: string, init: RequestInit, signal?: AbortSignal, fetcher: typeof fetch = fetch): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort(); else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, AI_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    return { status: response.status, body: await response.json().catch(() => null) };
  } catch (error) {
    if (timedOut) throw new AiReviewError('timeout');
    if (signal?.aborted) throw error;
    throw new AiReviewError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'other');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** Claude models that take the server-side refusal fallback (the Claude API reference, Nov 2026). */
export const claudeTakesFallback = (model: string): boolean => /^claude-(fable-5-[12]|opus-5(-5)?|sonnet-5-5)$/.test(model);
/** `output_config.effort` is refused by Haiku 4.5, Sonnet 4.5 and older Claude models. */
export const claudeTakesEffort = (model: string): boolean => !/^claude-(haiku-4|sonnet-4-5|opus-4-[01]|3)/.test(model);

/** Claude, through Anthropic's own SDK (loaded only when chosen), with structured output and refusal fallback where the model takes it. */
async function askClaude(settings: AiProviderSettings, prompt: string, jpegBase64: string, signal: AbortSignal | undefined, fetcher: typeof fetch): Promise<string> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  // The person's own key, used from their own device: there is no InFlight server in between.
  const client = new Anthropic({ apiKey: settings.key.trim(), dangerouslyAllowBrowser: true, timeout: AI_REQUEST_TIMEOUT_MS, maxRetries: 1, fetch: fetcher });
  const model = settings.model.trim() || DEFAULT_AI_MODEL.anthropic;
  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 2000,
      // Only the models that accept them: Haiku has no server-side fallback, and older models refuse `effort`.
      ...(claudeTakesFallback(model) ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      output_config: { ...(claudeTakesEffort(model) ? { effort: 'low' as const } : {}), format: { type: 'json_schema', schema: AI_REVIEW_SCHEMA as unknown as Record<string, unknown> } },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpegBase64 } },
        { type: 'text', text: prompt },
      ] }],
    }, { signal });
    if (response.stop_reason === 'refusal') throw new AiReviewError('refused');
    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
    if (!text) throw new AiReviewError('unreadable');
    return text;
  } catch (error) {
    if (error instanceof AiReviewError || signal?.aborted) throw error;
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) throw new AiReviewError('key');
    // 402 billing_error: the account has no credit left.
    if (error instanceof Anthropic.APIError && error.status === 402) throw new AiReviewError('credit');
    if (error instanceof Anthropic.APIConnectionTimeoutError) throw new AiReviewError('timeout');
    if (error instanceof Anthropic.APIConnectionError) throw new AiReviewError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'other');
    throw new AiReviewError('other', error instanceof Anthropic.APIError ? error.message : '');
  }
}

/**
 * Ask the chosen provider for a review of one small JPEG (base64). Returns only a checked answer; throws an
 * AiReviewError when it can't (no consent, bad key, offline, refused, or an answer that isn't the expected shape).
 */
export async function askForReview(settings: AiProviderSettings, consentVersion: string, prompt: string, jpegBase64: string, signal?: AbortSignal, given?: typeof fetch): Promise<AiReview> {
  // The owner can switch the second opinion off (src/core/featureSwitches.ts): no request is made, calmly.
  if (ownerSwitchOff('own-ai-second-opinion')) throw new AiReviewError('switchedOff');
  if (settings.consent !== consentFor(consentVersion, settings)) throw new AiReviewError('setup');
  if (settings.kind === 'inflight') return askInFlight(prompt, jpegBase64, signal, given);
  if (settings.kind !== 'openai' && !settings.key.trim()) throw new AiReviewError('setup');
  if (settings.kind === 'openai' && !settings.model.trim()) throw new AiReviewError('setup');
  const fetcher = given ?? await defaultFetch();
  let text: string | null;
  if (settings.kind === 'anthropic') {
    text = await askClaude(settings, prompt, jpegBase64, signal, fetcher);
  } else {
    // Gemini picks a suitable model for the key when none is given (the species helper's own choice).
    const pick = async () => (await import('./onlineHelper')).checkKey(settings.key.trim(), fetcher, signal);
    const resolved = settings.kind === 'gemini' && !settings.model.trim() ? { ...settings, model: (await pick()).model } : settings;
    const { url, init } = buildAiRequest(resolved, prompt, jpegBase64);
    const { status, body } = await send(url, init, signal, fetcher);
    if (status === 401 || status === 403) throw new AiReviewError('key');
    if (noCreditLeft(status, body)) throw new AiReviewError('credit');
    if (status < 200 || status >= 300) throw new AiReviewError('other', `The provider answered with status ${status}.`);
    text = readAiAnswer(settings.kind, body);
  }
  const review = text ? parseAiReview(text) : null;
  if (!review) throw new AiReviewError('unreadable');
  return review;
}

/**
 * InFlight's own AI for invited testers: the signed-in account's Firebase token is swapped for a short-lived control-plane
 * session (never stored), and one consented, metadata-free preview goes to `/v1/ai/suggest`. The answer is slider values
 * only, checked again here. The account's standing Gemini consent is set on the server when the person agrees in the app.
 */
async function askInFlight(_prompt: string, jpegBase64: string, signal: AbortSignal | undefined, given?: typeof fetch): Promise<AiReview> {
  if (!CONTROL_PLANE) throw new AiReviewError('setup');
  const fetcher = given ?? await defaultFetch();
  const [{ firebaseAuth }, { controlPlaneTransport }, { HelperError }] = await Promise.all([
    import('./firebaseAuth'), import('./controlPlaneTransport'), import('../core/onlineHelper'),
  ]);
  const idToken = await firebaseAuth.idToken().catch(() => null);
  if (!idToken) throw new AiReviewError('signIn');
  const session = await sessionFor(CONTROL_PLANE, idToken, fetcher, signal);
  try {
    const proposal = await controlPlaneTransport(CONTROL_PLANE, () => session, fetcher, () => true).suggest(jpegBase64, signal);
    // Slider values only: the app supplies the sentence shown with them, in the person's language.
    return { summary: '', points: [], suggestion: proposal };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof HelperError) {
      if (error.failure === 'auth') throw new AiReviewError(/plan/i.test(error.message) ? 'notInvited' : 'signIn');
      if (error.failure === 'timeout' || error.failure === 'offline') throw new AiReviewError(error.failure);
      if (error.failure === 'rate') throw new AiReviewError('other', error.message);
    }
    throw new AiReviewError('other');
  }
}

/** Swap a Firebase ID token for a short-lived control-plane session. Never stored. */
export async function sessionFor(origin: string, idToken: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<string> {
  let response: Response;
  try {
    response = await fetcher(`${origin}/v1/auth/firebase`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential: idToken }),
      signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new AiReviewError(typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'other');
  }
  const body = await response.json().catch(() => null) as { accessToken?: unknown } | null;
  if (!response.ok || typeof body?.accessToken !== 'string' || !body.accessToken || body.accessToken.length > 8192) throw new AiReviewError('signIn');
  return body.accessToken;
}

/**
 * A quick check that the chosen provider answers with this key and address. It lists the provider's models and sends
 * **no photo**, so it needs no preview agreement. Throws an AiReviewError in plain categories when it can't.
 */
export async function testAiConnection(settings: AiProviderSettings, signal?: AbortSignal, given?: typeof fetch): Promise<void> {
  if (settings.kind === 'inflight') throw new AiReviewError('setup');
  if (settings.kind !== 'openai' && !settings.key.trim()) throw new AiReviewError('setup');
  const fetcher = given ?? await defaultFetch();
  if (settings.kind === 'gemini') {
    const [{ checkKey }, { HelperError }] = await Promise.all([import('./onlineHelper'), import('../core/onlineHelper')]);
    try { await checkKey(settings.key.trim(), fetcher, signal); return; } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof HelperError) {
        if (error.failure === 'auth') throw new AiReviewError('key');
        if (error.failure === 'offline' || error.failure === 'timeout') throw new AiReviewError(error.failure);
      }
      throw new AiReviewError('other');
    }
  }
  const request = settings.kind === 'anthropic'
    ? { url: 'https://api.anthropic.com/v1/models?limit=1', headers: {
      'x-api-key': settings.key.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    } as Record<string, string> }
    : { url: `${normalisedOpenAiBaseUrl(settings.baseUrl ?? '')}/models`,
      headers: (settings.key.trim() ? { authorization: `Bearer ${settings.key.trim()}` } : {}) as Record<string, string> };
  const { status } = await send(request.url, { method: 'GET', headers: request.headers }, signal, fetcher);
  if (status === 401 || status === 403) throw new AiReviewError('key');
  if (status < 200 || status >= 300) throw new AiReviewError('other', `The provider answered with status ${status}.`);
}

/**
 * The provider's own list of models, read with the person's key. Sends no photo, so it needs no preview agreement.
 * Throws an AiReviewError in plain categories when it can't (no key, key refused, no credit, offline).
 */
export async function listAiModels(provider: ByoProvider, key: string, baseUrl?: string, signal?: AbortSignal, given?: typeof fetch): Promise<LiveModel[]> {
  if (PROVIDER_FACTS[provider].keyNeeded && !key.trim()) throw new AiReviewError('setup');
  const address = provider === 'custom' ? normalisedOpenAiBaseUrl(baseUrl ?? '') : undefined;
  const { url, headers } = modelListRequest(provider, key, address);
  const fetcher = given ?? await defaultFetch();
  const { status, body } = await send(url, { method: 'GET', headers }, signal, fetcher);
  if (status === 401 || status === 403) throw new AiReviewError('key');
  if (noCreditLeft(status, body)) throw new AiReviewError('credit');
  if (status < 200 || status >= 300) throw new AiReviewError('other', `The provider answered with status ${status}.`);
  return parseModelList(provider, body);
}
