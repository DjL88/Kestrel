import { AI_REVIEW_CONSENT_VERSION } from '../core/aiReview';
import { AiReviewError, consentFor, type AiProviderSettings } from './aiProviders';
import type { AskJson } from './aiCompanion';

/**
 * A deterministic stand-in for the person's own AI provider, for tests and for browser tests of the interface. It makes
 * no network call and needs no key. It answers from fixed JSON, run through the same checks (`parse`) as a real answer,
 * and records exactly what it was asked, so a test can prove what would have been sent.
 */
export const STUB_TAGS = {
  tags: [
    { label: 'bird', group: 'subject', unsure: false },
    { label: 'wetland', group: 'scene', unsure: false },
    { label: 'golden hour', group: 'lighting', unsure: false },
    { label: 'kingfisher', group: 'type', unsure: false },
  ],
};

export const STUB_CAPTION = {
  caption: 'Quiet light over the water, and a small bird holding very still.',
  hashtags: ['birds', 'goldenhour', 'wetland'],
  altText: 'A small bird perched near still water in warm evening light.',
  unsure: [] as string[],
};

export interface StubCall { prompt: string; preview: string; schema: object; consent: string }

export interface StubAsk { ask: AskJson; calls: StubCall[] }

/** `answer` picks the reply by the question; throw from it to model a failure. */
export function stubAsk(answer: (prompt: string) => unknown = (prompt) => (/caption/i.test(prompt) ? STUB_CAPTION : STUB_TAGS)): StubAsk {
  const calls: StubCall[] = [];
  const ask = (async (settings: AiProviderSettings, consentVersion: string, prompt: string, preview: string, parse: (text: string) => unknown, schema: object) => {
    calls.push({ prompt, preview, schema, consent: settings.consent ?? '' });
    const parsed = parse(JSON.stringify(answer(prompt)));
    if (parsed === null) throw new AiReviewError('unreadable');
    return parsed;
  }) as unknown as AskJson;
  return { ask, calls };
}

/** Settings for a pretend provider that has been agreed to. Its key is a dummy, never a real one. */
export function stubProviderSettings(over: Partial<AiProviderSettings> = {}): AiProviderSettings {
  const base = { kind: 'gemini', key: 'stub-not-a-real-key', model: 'stub-model', baseUrl: '' } as AiProviderSettings;
  return { ...base, ...over, consent: consentFor(AI_REVIEW_CONSENT_VERSION, { ...base, ...over }) } as AiProviderSettings;
}
