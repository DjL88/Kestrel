/** Pure helpers for V3's "Your own AI" (Settings, AiSection.tsx) and Edit › Auto › Second opinion. */
import { AI_REVIEW_CONSENT_VERSION } from '../../core/aiReview';
import { aiReviewText as A } from '../../i18n/areas/aiReview';
import { AiReviewError, consentFor, type AiProviderKind, type AiProviderSettings } from '../../providers/aiProviders';

/** The providers V3 offers. */
export const V3_AI_KINDS: readonly AiProviderKind[] = ['openai', 'gemini', 'anthropic'];

/** The saved settings V3 may use: a V3 provider, or nothing. */
export function v3AiSettings(saved: AiProviderSettings | null): AiProviderSettings | null {
  return saved && V3_AI_KINDS.includes(saved.kind) ? saved : null;
}

/** True when the person has agreed to send a preview to exactly this destination. */
export const previewAgreed = (settings: AiProviderSettings | null): boolean =>
  !!settings && settings.consent === consentFor(AI_REVIEW_CONSENT_VERSION, settings);

/** Plain words for a failed AI call. */
export function aiErrorWords(error: unknown): string {
  const reason = error instanceof AiReviewError ? error.reason : 'other';
  const words = A.errors as Record<string, string>;
  return words[reason] ?? A.errors.other;
}

