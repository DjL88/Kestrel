/** Pure helpers for V3's "Your own AI" (Settings, AiSection.tsx) and Edit › Auto › Second opinion. */
import { AI_REVIEW_CONSENT_VERSION } from '../../core/aiReview';
import { aiReviewText as A } from '../../i18n/areas/aiReview';
import { AiReviewError, consentFor, destinationHost, type AiProviderKind, type AiProviderSettings } from '../../providers/aiProviders';
import type { PhotoEdit } from '../../core/photoEdits';
import { conservativeReviewTargets } from '../../core/photoReviewStep';
import type { RecipeProposal } from '../../core/recipeProposal';
import { EXPOSURE_LIMITS, SATURATION_LIMITS, WARMTH_LIMITS } from './sliders';
import { PROVIDER_FACTS, type ByoEntry, type InOrderResult, type MovedOnBecause } from '../../core/byoAi';
import { byoAiSettings, byoKey } from '../../providers/byoSettings';
import { say, T } from './text';

/** The providers V3 offers. */
export const V3_AI_KINDS: readonly AiProviderKind[] = ['openai', 'gemini', 'anthropic'];

/** The saved settings V3 may use: a V3 provider, or nothing. */
export function v3AiSettings(saved: AiProviderSettings | null): AiProviderSettings | null {
  return saved && V3_AI_KINDS.includes(saved.kind) ? saved : null;
}

/** True when the person has agreed to send a preview to exactly this destination. */
export const previewAgreed = (settings: AiProviderSettings | null): boolean =>
  !!settings && settings.consent === consentFor(AI_REVIEW_CONSENT_VERSION, settings);

/** True when this provider has what it needs to be asked: its key (where one is needed), a model and an address. */
export function entryReady(entry: ByoEntry, key = byoKey(entry.provider)): boolean {
  if (PROVIDER_FACTS[entry.provider].keyNeeded && !key.trim()) return false;
  if (entry.provider === 'custom' && !entry.baseUrl) return false;
  // Gemini picks a suitable model for the key when none is given.
  return entry.provider === 'gemini' || !!entry.model.trim();
}

/** True when the person has agreed to send a preview to exactly this provider's destination. */
export const entryAgreed = (entry: ByoEntry): boolean => previewAgreed(byoAiSettings(entry));

/** Only a credit or quota that ran out, or a refused key, moves the question to the person's next provider. */
export const movedOnBecause = (error: unknown): MovedOnBecause | null =>
  error instanceof AiReviewError && (error.reason === 'credit' || error.reason === 'key') ? error.reason : null;

/** "Gemini said there's no credit left, so Claude was asked instead." for each provider passed over; null when none. */
export function movedOnWords(result: InOrderResult<unknown>): string | null {
  if (!result.ok || !result.movedOn.length) return null;
  // A provider by its name; an address of the person's own (Ollama, LM Studio) by its host.
  const names = [...result.movedOn.map((m) => m.entry), result.used].map((entry) => (entry.provider === 'custom'
    ? destinationHost(byoAiSettings(entry)) : PROVIDER_FACTS[entry.provider].name));
  return result.movedOn.map((moved, index) => say(moved.because === 'credit' ? 'byoMovedOnCredit' : 'byoMovedOnKey', { from: names[index], to: names[index + 1] })).join(' ');
}

/** Plain words for a failed AI call. */
export function aiErrorWords(error: unknown): string {
  const reason = error instanceof AiReviewError ? error.reason : 'other';
  if (reason === 'credit') return T.byoErrCredit;
  const words = A.errors as Record<string, string>;
  return words[reason] ?? A.errors.other;
}


/** The only sliders the AI may suggest (PRODUCT-SPEC §5: bounded recipe changes), with V3's own slider ranges. */
export const SECOND_OPINION_SLIDERS = {
  exposure: EXPOSURE_LIMITS,
  warmth: WARMTH_LIMITS,
  // The recipe's `colour` is Saturation; its -2 means black and white, so V3 stops short of it (sliders.ts).
  colour: SATURATION_LIMITS,
  vibrance: [-2, 2],
  contrast: [-2, 2],
  highlights: [-2, 2],
  shadows: [-2, 2],
  whites: [-2, 2],
  blacks: [-2, 2],
} as const satisfies Record<string, readonly [number, number]>;
export type SecondOpinionSlider = keyof typeof SECOND_OPINION_SLIDERS;

/**
 * The AI's suggestion as a recipe patch the person may Apply: only the nine allowed sliders, held to one small step
 * from the current recipe (`conservativeReviewTargets`: at most 0.2 exposure or 0.3 elsewhere, rounded to 0.05), then
 * kept inside V3's slider ranges. Anything else the answer carries is ignored. Empty when there is nothing to change.
 */
export function secondOpinionPatch(recipe: PhotoEdit, suggestion: RecipeProposal): Partial<PhotoEdit> {
  const allowed: RecipeProposal = {};
  for (const key of Object.keys(SECOND_OPINION_SLIDERS) as SecondOpinionSlider[]) {
    if (typeof suggestion[key] === 'number') allowed[key] = suggestion[key];
  }
  const targets = conservativeReviewTargets(recipe, allowed);
  const patch: Partial<Record<SecondOpinionSlider, number>> = {};
  for (const [key, value] of Object.entries(targets) as [SecondOpinionSlider, number][]) {
    const range = SECOND_OPINION_SLIDERS[key];
    if (!range) continue;
    const clamped = Math.round(Math.min(range[1], Math.max(range[0], value)) * 20) / 20;
    const before = Number(recipe[key]) || 0;
    if (Math.abs(clamped - before) >= 0.025) patch[key] = clamped;
  }
  return patch as Partial<PhotoEdit>;
}

/** "Warmth: +0.30" lines for the suggested patch, in the session's language. */
export function secondOpinionLines(recipe: PhotoEdit, patch: Partial<PhotoEdit>): string[] {
  return (Object.keys(SECOND_OPINION_SLIDERS) as SecondOpinionSlider[]).flatMap((key) => {
    const value = patch[key];
    if (typeof value !== 'number') return [];
    const change = Math.round((value - (Number(recipe[key]) || 0)) * 100) / 100;
    const shown = `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change).toFixed(2)}`;
    return [A.changeLine(A.slider[key], shown)];
  });
}

/** A stable fingerprint of a recipe, so Apply is refused if the photo changed after the AI looked at it. */
export const recipeKey = (recipe: PhotoEdit | null | undefined): string => JSON.stringify(recipe ?? null);
