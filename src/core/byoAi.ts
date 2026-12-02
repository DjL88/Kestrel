/**
 * Bring your own AI (owner, 2 Dec 2026): the person chooses one or more AI providers, adds their own key (or signs in),
 * picks a model that can look at a photo, and puts the providers in order. One is used at a time: the first in their
 * order. If it says the account has no credit left, or the key is refused, the next in their order is asked, and the
 * person is told. Nothing else ever moves to another provider, and nothing goes to a provider they have not allowed.
 *
 * Pure: no network, no storage. What a provider's own model list says comes first (`parseModelList`); this file's small
 * table adds only what the lists don't say: the price used to put the cheapest first, and whether a model takes photos
 * where the list doesn't say. A model the table doesn't know is listed plainly, with no price and no claim. Unknown stays
 * unknown.
 */
import type { BrandIconId } from './brandIcons';

export type ByoProvider = 'gemini' | 'openai' | 'anthropic' | 'mistral' | 'openrouter' | 'custom';
/** The order they are offered in Settings. */
export const BYO_PROVIDERS: readonly ByoProvider[] = ['gemini', 'openai', 'anthropic', 'mistral', 'openrouter', 'custom'];

export interface ProviderFacts {
  /** The provider's own name. Never translated. */
  name: string;
  /** Its mark (brandIcons.ts), shown beside the name, never instead of it. Null where no reviewed artwork is in the app. */
  logo: BrandIconId | null;
  /** Where the person gets a key: opened by them, in their browser. */
  keyPage: string | null;
  /** False for a model on this computer, which may need no key. */
  keyNeeded: boolean;
  /** The OpenAI-compatible address, for the providers asked that way. */
  baseUrl?: string;
  /** Where this file's prices for the provider come from, and when they were read. Null: prices not known, not ranked. */
  prices: { source: string; checked: string } | null;
  /** A free allowance, only where the provider publishes one; with what it costs in privacy, said plainly. */
  free: { source: string; checked: string; usesYourData: boolean } | null;
  /** The person can sign in instead of pasting a key (the provider makes a key for InFlight). */
  signIn?: boolean;
}

export const PROVIDER_FACTS: Record<ByoProvider, ProviderFacts> = {
  gemini: {
    name: 'Google Gemini', logo: 'gemini', keyPage: 'https://aistudio.google.com/apikey', keyNeeded: true,
    prices: { source: 'https://aistudio.google.com/docs/pricing', checked: '2026-12-02' },
    // Google's pricing page: free of charge on the free tier for the models marked `free` below, where Google uses what
    // is sent to improve its products; the paid tier does not.
    free: { source: 'https://aistudio.google.com/docs/pricing', checked: '2026-12-02', usesYourData: true },
  },
  openai: {
    name: 'OpenAI', logo: null, keyPage: 'https://platform.openai.com/api-keys', keyNeeded: true, baseUrl: 'https://api.openai.com/v1',
    prices: { source: 'https://developers.openai.com/api/docs/pricing', checked: '2026-12-02' }, free: null,
  },
  anthropic: {
    name: 'Anthropic Claude', logo: 'anthropic', keyPage: 'https://platform.claude.com/settings/keys', keyNeeded: true,
    prices: { source: 'https://platform.claude.com/docs/en/about-claude/pricing', checked: '2026-11-03' }, free: null,
  },
  mistral: {
    name: 'Mistral AI', logo: null, keyPage: 'https://console.mistral.ai/api-keys', keyNeeded: true, baseUrl: 'https://api.mistral.ai/v1',
    // Mistral's pricing page lists no per-model API prices (checked 2 Dec 2026): not ranked.
    prices: null, free: null,
  },
  openrouter: {
    name: 'OpenRouter', logo: null, keyPage: 'https://openrouter.ai/settings/keys', keyNeeded: true, baseUrl: 'https://openrouter.ai/api/v1',
    // Its model list may carry each model's price and whether it takes images; used only when it does.
    prices: null, free: null,
    // OAuth PKCE (openrouter.ai/docs, OAuth): no app registration; a localhost callback on any port is allowed.
    signIn: true,
  },
  custom: {
    name: 'Ollama, LM Studio or another address', logo: null, keyPage: null, keyNeeded: false,
    prices: null, free: null,
  },
};

interface KnownModel {
  id: string;
  /** True or false only where a published source says so; null when it does not. */
  vision: boolean | null;
  /** List price, US dollars per million input tokens, from the provider's source above. */
  input: number;
  /** On the provider's published free tier. */
  free?: boolean;
}

/**
 * Only models whose list price was read from the provider's own page on the date in PROVIDER_FACTS. Photo input is
 * marked true only where a published source says the model takes images; otherwise it is null (the list or the person
 * decides). Anthropic's model list says it for every model itself (`capabilities.image_input`).
 */
export const KNOWN_MODELS: Partial<Record<ByoProvider, readonly KnownModel[]>> = {
  gemini: [
    { id: 'gemini-2.5-flash-lite', vision: true, input: 0.10, free: true },
    { id: 'gemini-3.1-flash-lite', vision: true, input: 0.25, free: true },
    { id: 'gemini-3.5-flash-lite', vision: true, input: 0.30, free: true },
    { id: 'gemini-3-flash-preview', vision: true, input: 0.50, free: true },
    { id: 'gemini-3.6-flash', vision: null, input: 0.75, free: true },
    { id: 'gemini-3.8-flash', vision: null, input: 0.75, free: true },
    { id: 'gemini-4-hydrogen', vision: null, input: 1.50, free: true },
    { id: 'gemini-3.1-pro-preview', vision: null, input: 2.00 },
    { id: 'gemini-4-neon', vision: null, input: 3.00 },
    { id: 'gemini-4-argon', vision: null, input: 4.00 },
    { id: 'gemini-4-carbon', vision: null, input: 4.00 },
  ],
  openai: [
    { id: 'gpt-5-nano', vision: true, input: 0.05 },
    { id: 'gpt-6-luna', vision: null, input: 0.10 },
    { id: 'gpt-4o-mini', vision: true, input: 0.15 },
    { id: 'gpt-5.4-nano', vision: null, input: 0.20 },
    { id: 'gpt-5.6-luna', vision: null, input: 0.20 },
    { id: 'gpt-5-mini', vision: true, input: 0.25 },
    { id: 'gpt-4.1-mini', vision: true, input: 0.40 },
    { id: 'gpt-5.4-mini', vision: null, input: 0.75 },
    { id: 'gpt-6.1-terra', vision: null, input: 1.00 },
    { id: 'gpt-5', vision: true, input: 1.25 },
    { id: 'gpt-5.1', vision: null, input: 1.25 },
    { id: 'gpt-5.2', vision: null, input: 1.75 },
    { id: 'gpt-4.1', vision: true, input: 2.00 },
    { id: 'o3', vision: true, input: 2.00 },
    { id: 'gpt-5.6-terra', vision: null, input: 2.00 },
    { id: 'gpt-6-sol', vision: null, input: 2.00 },
    { id: 'gpt-6.1-sol', vision: null, input: 2.00 },
    { id: 'gpt-6.2-sol', vision: null, input: 2.00 },
    { id: 'gpt-4o', vision: true, input: 2.50 },
    { id: 'gpt-5.4', vision: null, input: 2.50 },
    { id: 'gpt-5.5', vision: null, input: 5.00 },
    { id: 'gpt-5.6-sol', vision: null, input: 5.00 },
    { id: 'gpt-6.2-astra', vision: null, input: 8.00 },
    { id: 'gpt-6-astra', vision: null, input: 10.00 },
    { id: 'gpt-5-pro', vision: null, input: 15.00 },
    { id: 'o3-pro', vision: null, input: 20.00 },
    { id: 'gpt-5.2-pro', vision: null, input: 21.00 },
    { id: 'gpt-5.4-pro', vision: null, input: 30.00 },
    { id: 'gpt-5.5-pro', vision: null, input: 30.00 },
  ],
  anthropic: [
    { id: 'claude-haiku-5-5', vision: true, input: 0.10 },
    { id: 'claude-haiku-4-5', vision: true, input: 1.00 },
    { id: 'claude-sonnet-5-5', vision: true, input: 2.00 },
    { id: 'claude-sonnet-5', vision: true, input: 2.00 },
    { id: 'claude-sonnet-4-6', vision: true, input: 3.00 },
    { id: 'claude-opus-5-5', vision: true, input: 4.00 },
    { id: 'claude-opus-5', vision: true, input: 5.00 },
    { id: 'claude-opus-4-8', vision: true, input: 5.00 },
    { id: 'claude-opus-4-7', vision: true, input: 5.00 },
    { id: 'claude-opus-4-6', vision: true, input: 5.00 },
    { id: 'claude-fable-5-2', vision: true, input: 8.00 },
    { id: 'claude-fable-5-1', vision: true, input: 10.00 },
    { id: 'claude-fable-5', vision: true, input: 10.00 },
  ],
};

/** One model as the provider's own list gives it. Anything the list doesn't say is left out. */
export interface LiveModel {
  id: string;
  name?: string;
  /** The list says whether it takes images. */
  vision?: boolean;
  /** The list says whether it answers chat requests (false for embeddings, speech, image making and so on). */
  chat?: boolean;
  /** The list's own price, US dollars per million input tokens. */
  input?: number;
}

/** A model the person may choose, as Settings lists it. */
export interface ModelChoice {
  id: string;
  name: string;
  /** True: takes photos. Null: not known. (Models known not to take photos are not offered.) */
  vision: boolean | null;
  /** US dollars per million input tokens, when known; used only to put the cheapest first. */
  input: number | null;
  /** On a published free tier, or priced at nothing by the provider's own list. */
  free: boolean;
}

/** Models that are not for a chat about a photo: embeddings, speech, image or video making, live audio and the like. */
const NOT_CHAT = /(embed|tts|whisper|transcri|dall-e|imagen|veo|lyria|genie|moderation|realtime|audio|live|image|robotics|aqa|search|ocr|voxtral|rerank|babbage|davinci|computer-use|codex)/i;

const known = (provider: ByoProvider, id: string): KnownModel | null => {
  const list = KNOWN_MODELS[provider] ?? [];
  // An exact id, or the same id with a date after it (gpt-4o-mini-2024-07-18).
  return list.find((model) => id === model.id || new RegExp(`^${model.id.replace(/[.]/g, '\\.')}-\\d{4}-\\d{2}-\\d{2}$`).test(id)) ?? null;
};

/**
 * What the person may choose from: the provider's own list, without models known not to take photos or not for chat,
 * cheapest first among those known to take photos (the list's own price first, then this file's), then the ones whose
 * price isn't known, then the ones not known to take photos, each by name.
 */
export function modelChoices(provider: ByoProvider, live: readonly LiveModel[]): ModelChoice[] {
  const seen = new Set<string>();
  const choices: ModelChoice[] = [];
  for (const model of live) {
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    if (model.chat === false || NOT_CHAT.test(model.id)) continue;
    const table = known(provider, model.id);
    const vision = model.vision ?? table?.vision ?? null;
    if (vision === false) continue;
    const input = typeof model.input === 'number' ? model.input : table ? table.input : null;
    choices.push({ id: model.id, name: model.name?.trim() || model.id, vision, input, free: input === 0 || !!table?.free });
  }
  const group = (choice: ModelChoice) => (choice.vision ? (choice.input !== null ? 0 : 1) : 2);
  return choices.sort((a, b) => group(a) - group(b) || (group(a) === 0 ? (a.input ?? 0) - (b.input ?? 0) : 0) || a.id.localeCompare(b.id));
}

/**
 * The model chosen for the person until they choose another: the cheapest known to take photos. Null when no model is
 * both known to take photos and priced: then the person chooses, and Settings says the prices aren't known.
 */
export function defaultModel(choices: readonly ModelChoice[]): string | null {
  return choices.find((choice) => choice.vision === true && choice.input !== null)?.id ?? null;
}

// ---- Reading each provider's model list ---------------------------------------------------------------------------

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' ? value as Record<string, unknown> : null);
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const flag = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined);

/** One entry of an OpenAI-style, Anthropic or Mistral list, reading every field those lists are known to carry. */
function listEntry(raw: unknown): LiveModel | null {
  const entry = record(raw);
  const id = text(entry?.id);
  if (!entry || !id) return null;
  const caps = record(entry.capabilities);
  const imageInput = record(caps?.image_input);
  const modalities = record(entry.architecture)?.input_modalities;
  const vision = flag(caps?.vision) ?? flag(imageInput?.supported) ?? (Array.isArray(modalities) ? modalities.includes('image') : undefined);
  const chat = flag(caps?.completion_chat);
  const prompt = Number(record(entry.pricing)?.prompt);
  const input = text(record(entry.pricing)?.prompt) !== undefined && Number.isFinite(prompt) && prompt >= 0 ? Math.round(prompt * 1e6 * 1e6) / 1e6 : undefined;
  const model: LiveModel = { id };
  const name = text(entry.display_name) ?? text(entry.name);
  if (name) model.name = name;
  if (vision !== undefined) model.vision = vision;
  if (chat !== undefined) model.chat = chat;
  if (input !== undefined) model.input = input;
  return model;
}

/** The models in a provider's list reply. An unreadable reply gives none. */
export function parseModelList(provider: ByoProvider, body: unknown): LiveModel[] {
  const reply = record(body);
  if (!reply) return [];
  if (provider === 'gemini') {
    const models = Array.isArray(reply.models) ? reply.models : [];
    return models.flatMap((raw): LiveModel[] => {
      const entry = record(raw);
      const id = text(entry?.name)?.replace(/^models\//, '');
      if (!entry || !id) return [];
      const methods = Array.isArray(entry.supportedGenerationMethods) ? entry.supportedGenerationMethods : [];
      const model: LiveModel = { id, chat: methods.includes('generateContent') };
      const name = text(entry.displayName);
      if (name) model.name = name;
      return [model];
    });
  }
  const data = Array.isArray(reply.data) ? reply.data : [];
  return data.flatMap((raw) => { const model = listEntry(raw); return model ? [model] : []; });
}

/** The request that lists a provider's models: sends no photo, only the key (where one is needed). */
export function modelListRequest(provider: ByoProvider, key: string, baseUrl?: string): { url: string; headers: Record<string, string> } {
  const bearer: Record<string, string> = key.trim() ? { authorization: `Bearer ${key.trim()}` } : {};
  if (provider === 'gemini') return { url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', headers: { 'x-goog-api-key': key.trim() } };
  if (provider === 'anthropic') {
    return { url: 'https://api.anthropic.com/v1/models?limit=1000', headers: {
      'x-api-key': key.trim(), 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true',
    } };
  }
  const base = (provider === 'custom' ? baseUrl ?? '' : PROVIDER_FACTS[provider].baseUrl ?? '').replace(/\/+$/, '');
  return { url: `${base}/models`, headers: bearer };
}

// ---- Order and moving on --------------------------------------------------------------------------------------------

/** One provider the person has set up. The key is kept apart (the secret store), never here. */
export interface ByoEntry {
  provider: ByoProvider;
  model: string;
  /** `custom` only: the OpenAI-compatible address (http://localhost:11434/v1 for Ollama). */
  baseUrl?: string;
  /** The agreement to send a preview to exactly this destination (aiProviders.consentFor), or null. */
  consent: string | null;
}

/** Move one provider up (-1) or down (+1) in the person's order. Unchanged at either end. */
export function moveEntry(entries: readonly ByoEntry[], provider: ByoProvider, step: -1 | 1): ByoEntry[] {
  const list = [...entries];
  const at = list.findIndex((entry) => entry.provider === provider);
  const to = at + step;
  if (at < 0 || to < 0 || to >= list.length) return list;
  [list[at], list[to]] = [list[to], list[at]];
  return list;
}

/** Why a provider was passed over for the next one. Only these two: nothing else moves a photo elsewhere. */
export type MovedOnBecause = 'credit' | 'key';

export type InOrderResult<T> =
  | { ok: true; value: T; used: ByoEntry; movedOn: { entry: ByoEntry; because: MovedOnBecause }[] }
  | { ok: false; error: unknown; tried: ByoEntry | null; movedOn: { entry: ByoEntry; because: MovedOnBecause }[] };

/**
 * Ask the person's providers in their order, one at a time, only those `usable` says may be asked (allowed, with a key,
 * reachable). When one answers that its credit or quota has run out, or that the key is refused (`movedOnBecause`), the
 * next is asked. Any other failure (offline, refused, an unreadable answer, Stop) ends there and is said as it is.
 */
export async function askInOrder<T>(
  entries: readonly ByoEntry[],
  usable: (entry: ByoEntry) => boolean,
  ask: (entry: ByoEntry) => Promise<T>,
  movedOnBecause: (error: unknown) => MovedOnBecause | null,
): Promise<InOrderResult<T>> {
  const movedOn: { entry: ByoEntry; because: MovedOnBecause }[] = [];
  let last: { entry: ByoEntry; error: unknown } | null = null;
  for (const entry of entries) {
    if (!usable(entry)) continue;
    try {
      return { ok: true, value: await ask(entry), used: entry, movedOn };
    } catch (error) {
      const because = movedOnBecause(error);
      if (!because) return { ok: false, error, tried: entry, movedOn };
      movedOn.push({ entry, because });
      last = { entry, error };
    }
  }
  return { ok: false, error: last?.error ?? null, tried: last?.entry ?? null, movedOn };
}

// ---- Signing in to OpenRouter (it makes a key for InFlight) --------------------------------------------------------

/**
 * OpenRouter's sign-in page (OAuth PKCE): the person signs in there and agrees, and OpenRouter sends a one-time code back
 * to `callbackUrl`. The key it then makes is labelled "InFlight" in their account, where they can see or remove it.
 */
export function openRouterSignInPage(args: { callbackUrl: string; challenge: string; state: string }): string {
  const query = new URLSearchParams({
    callback_url: args.callbackUrl, code_challenge: args.challenge, code_challenge_method: 'S256', state: args.state, key_label: 'InFlight',
  });
  return `https://openrouter.ai/auth?${query}`;
}

/** The code exchange: POST https://openrouter.ai/api/v1/auth/keys with this JSON body. */
export const OPENROUTER_KEYS_URL = 'https://openrouter.ai/api/v1/auth/keys';
export const openRouterExchange = (code: string, verifier: string) => ({ code, code_verifier: verifier, code_challenge_method: 'S256' });

/** The key from OpenRouter's answer, or null when the answer isn't one (empty, not text, spaces inside, far too long). */
export function openRouterKeyFrom(body: unknown): string | null {
  const key = (body as { key?: unknown } | null)?.key;
  return typeof key === 'string' && key.length > 0 && key.length <= 512 && !/\s/.test(key) ? key : null;
}
