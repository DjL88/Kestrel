import {
  CAPTION_SCHEMA, TAG_SUGGESTION_SCHEMA, captionPrompt, checkCompanionPreview, companionBlock, parseCaption, parseTagSuggestions, tagSuggestionPrompt,
  type CaptionContext, type CaptionDraft, type CompanionBlock, type TagContext, type TagSuggestion,
} from '../core/aiCompanion';
import { AI_REVIEW_CONSENT_VERSION } from '../core/aiReview';
import { AiReviewError, askForJson, consentFor, type AiProviderSettings } from './aiProviders';

/**
 * The person's own AI provider, asked for tag suggestions or a caption (rules: src/core/aiCompanion.ts). It reuses the
 * existing provider code and consent (`askForJson`, `consentFor`, the one `AI_REVIEW_CONSENT_VERSION`); there is no second
 * path, and no key or preview is ever logged here. Every method returns a result instead of throwing, so a failure can
 * never block editing or export: the caller shows one calm line, only because the person asked.
 */
export type CompanionFailure =
  | 'blocked' | 'badPreview' | 'cancelled'
  | 'setup' | 'key' | 'offline' | 'timeout' | 'refused' | 'unreadable' | 'switchedOff' | 'notInvited' | 'signIn' | 'other';

export type CompanionResult<T> = { ok: true; value: T } | { ok: false; reason: CompanionFailure; blocked?: CompanionBlock };

/** What the person did just now, for this one photo. `askedByPerson` is true only for the press of a button. */
export interface CompanionRequest {
  previewOn: boolean;
  askedByPerson: boolean;
  peopleInPhoto: boolean;
  personConfirmedPhoto: boolean;
}

export type AskJson = typeof askForJson;

async function run<T>(
  settings: AiProviderSettings | null, request: CompanionRequest, preview: string, prompt: string,
  parse: (text: string) => T | null, schema: object, signal: AbortSignal | undefined, ask: AskJson,
): Promise<CompanionResult<T>> {
  const blocked = companionBlock({
    previewOn: request.previewOn,
    provider: settings ? { kind: settings.kind, consented: settings.consent === consentFor(AI_REVIEW_CONSENT_VERSION, settings) } : null,
    askedByPerson: request.askedByPerson, peopleInPhoto: request.peopleInPhoto, personConfirmedPhoto: request.personConfirmedPhoto,
  });
  if (blocked || !settings) return { ok: false, reason: 'blocked', ...(blocked ? { blocked } : {}) };
  // Checked immediately before sending: a preview that is too big or carries metadata is never sent, not even "just this once".
  if (!checkCompanionPreview(preview).ok) return { ok: false, reason: 'badPreview' };
  try {
    return { ok: true, value: await ask(settings, AI_REVIEW_CONSENT_VERSION, prompt, preview, parse, schema, signal) };
  } catch (error) {
    if (signal?.aborted) return { ok: false, reason: 'cancelled' };
    return { ok: false, reason: error instanceof AiReviewError ? error.reason : 'other' };
  }
}

export interface CompanionProvider {
  suggestTags(preview: string, context: TagContext, request: CompanionRequest, signal?: AbortSignal): Promise<CompanionResult<TagSuggestion[]>>;
  writeCaption(preview: string, context: CaptionContext, request: CompanionRequest, signal?: AbortSignal): Promise<CompanionResult<CaptionDraft>>;
}

/** The companion for the person's saved provider. `ask` is injectable so tests use a stub and never a network. */
export function companionFor(settings: AiProviderSettings | null, ask: AskJson = askForJson): CompanionProvider {
  return {
    suggestTags: (preview, context, request, signal) => run(settings, request, preview, tagSuggestionPrompt(context),
      (text) => parseTagSuggestions(text, context), TAG_SUGGESTION_SCHEMA, signal, ask),
    writeCaption: (preview, context, request, signal) => run(settings, request, preview, captionPrompt(context),
      parseCaption, CAPTION_SCHEMA, signal, ask),
  };
}
