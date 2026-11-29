/**
 * The person's own AI provider as an optional companion: subject tag suggestions, a caption for sharing, and (later) a
 * third opinion on the edit options. Pure: the questions, the shape of the answers, strict checks of what comes back,
 * the rules for when a question may be asked, and a check of the preview before it leaves the device. Nothing here
 * sends anything; `src/providers/aiCompanion.ts` does that, only for the person's own provider and only when asked.
 *
 * Rules (owner decisions, 29 Nov 2026):
 * - Off unless the person set up their own provider and agreed to the destination (the existing consent), and the
 *   preview switch is on. Every question is one visible action by the person. Never automatic, never a background batch.
 * - What is sent is one downsized preview (about 1,024 px, JPEG, no EXIF, GPS, file path or identifier). Never the original.
 * - A photo with people in it is not sent unless the person confirms for that photo.
 * - The answer is advice. Tags are suggestions the person accepts or dismisses one by one; a species or aircraft type is only
 *   ever "might be…" and never replaces the person's own tags or the on-device species head. A caption never states a
 *   fact the AI cannot know (species, place, camera settings) unless the person supplied it or accepted that tag.
 * - The AI never generates pixels and never edits.
 */
import { MAX_TAG_LENGTH, cleanTag } from './subjectTags';

/** The longest edge, in pixels, of the preview that may be sent. */
export const COMPANION_PREVIEW_EDGE = 1024;
/** A little slack for a resize that rounds up; anything bigger than this is refused, never silently sent. */
export const COMPANION_PREVIEW_LIMIT = COMPANION_PREVIEW_EDGE + 16;

// ---------------------------------------------------------------------------------------------------------------------
// Whether a question may be asked at all.

export type CompanionBlock = 'switchedOff' | 'noProvider' | 'noConsent' | 'ownerOnlyProvider' | 'peopleNeedConfirmation' | 'notAsked';

export interface CompanionGate {
  /** The preview switch (workflowPreviewOn('ownAiCompanion')). */
  previewOn: boolean;
  /** The saved provider, as its kind, and whether the person agreed to its exact destination (consent matches). */
  provider: { kind: string; consented: boolean } | null;
  /** True only for the press of a button by the person, for this photo, right now. */
  askedByPerson: boolean;
  /** Whether the on-device checks found people in this photo, and whether the person said "send it anyway" for this photo. */
  peopleInPhoto: boolean;
  personConfirmedPhoto: boolean;
}

/** Null when the question may be asked, otherwise the first reason it may not. Order matters: the calmest reason first. */
export function companionBlock(gate: CompanionGate): CompanionBlock | null {
  if (!gate.previewOn) return 'switchedOff';
  if (!gate.provider) return 'noProvider';
  // InFlight's own invited-tester AI is a different, server-side thing. The companion only ever uses the person's own provider.
  if (gate.provider.kind === 'inflight') return 'ownerOnlyProvider';
  if (!gate.provider.consented) return 'noConsent';
  if (!gate.askedByPerson) return 'notAsked';
  if (gate.peopleInPhoto && !gate.personConfirmedPhoto) return 'peopleNeedConfirmation';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The preview that leaves the device: checked, never trusted.

export interface JpegFacts { width: number; height: number; metadataSegments: string[] }

/**
 * Read a base64 JPEG's size and any metadata segments without decoding it. Metadata segments are the places EXIF (APP1),
 * XMP (APP1), IPTC (APP13), maker data (APP2 to APP15 other than the colour profile) and comments (COM) live. A plain
 * JFIF header (APP0) and an ICC colour profile (APP2 "ICC_PROFILE") are fine. Returns null when it is not a JPEG.
 */
export function inspectJpeg(base64: string): JpegFacts | null {
  let bytes: Uint8Array;
  try {
    const binary = atob(base64.replace(/^data:image\/jpeg;base64,/, ''));
    bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch { return null; }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const metadataSegments: string[] = [];
  let width = 0; let height = 0;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd9 || marker === 0xda) break; // end of image, or the picture data starts
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return null;
    const body = i + 4;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && body + 5 <= bytes.length) { height = (bytes[body + 1] << 8) | bytes[body + 2]; width = (bytes[body + 3] << 8) | bytes[body + 4]; }
    if (marker === 0xfe) metadataSegments.push('COM');
    else if (marker >= 0xe1 && marker <= 0xef) {
      const tag = String.fromCharCode(...bytes.slice(body, Math.min(body + 12, i + 2 + length)));
      if (!(marker === 0xe2 && tag.startsWith('ICC_PROFILE'))) metadataSegments.push(`APP${marker - 0xe0}`);
    }
    i += 2 + length;
  }
  return width && height ? { width, height, metadataSegments } : null;
}

export type PreviewCheck = { ok: true; width: number; height: number } | { ok: false; reason: 'notJpeg' | 'tooLarge' | 'hasMetadata' };

/** Every preview passes this immediately before it is sent. A failure means nothing is sent. */
export function checkCompanionPreview(base64: string): PreviewCheck {
  const facts = inspectJpeg(base64);
  if (!facts) return { ok: false, reason: 'notJpeg' };
  if (Math.max(facts.width, facts.height) > COMPANION_PREVIEW_LIMIT) return { ok: false, reason: 'tooLarge' };
  if (facts.metadataSegments.length) return { ok: false, reason: 'hasMetadata' };
  return { ok: true, width: facts.width, height: facts.height };
}

// ---------------------------------------------------------------------------------------------------------------------
// Tag suggestions.

export const SUGGESTION_GROUPS = ['subject', 'scene', 'lighting', 'type'] as const;
/** `type` is a species or an aircraft, vehicle or similar type: always offered as "might be…". */
export type SuggestionGroup = (typeof SUGGESTION_GROUPS)[number];
export const MAX_TAG_SUGGESTIONS = 8;

export interface TagSuggestion {
  /** Plain words, as they would be saved as an ordinary tag. */
  label: string;
  group: SuggestionGroup;
  /** Shown as "might be…". Always true for `type`; also true when the AI says it is unsure. */
  maybe: boolean;
}

export interface TagContext {
  languageName: string;
  /** The person's own tags for this photo, never overridden. */
  personTags: readonly string[];
  /** Tags the person dismissed before; not offered again. */
  dismissed?: readonly string[];
  /** The on-device species head's answer, when it has one. A species or type from the AI is then not offered at all. */
  ownSpecies?: string | null;
}

export const TAG_SUGGESTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['tags'],
  properties: { tags: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['label', 'group', 'unsure'],
    properties: { label: { type: 'string' }, group: { type: 'string', enum: [...SUGGESTION_GROUPS] }, unsure: { type: 'boolean' } },
  } } },
} as const;

export function tagSuggestionPrompt(context: TagContext): string {
  return [
    'You are helping a photographer tag one photo so they can find it later. Suggest a few short, plain tags for what is plainly visible.',
    'Groups: subject (for example bird, aircraft, landscape, person), scene (for example beach, woodland, runway), lighting (for example golden hour, overcast, backlit), type (a species of animal or a type of aircraft or vehicle).',
    'Use "type" only when you can see enough to name it, and set unsure to true whenever you are not certain. Never name or describe a particular person; the word "person" is fine.',
    'Never guess a place name, a date or camera settings. Do not repeat the photographer\'s own tags.',
    context.personTags.length ? `Their tags so far: ${context.personTags.join(', ')}.` : '',
    `Write every tag in ${context.languageName}, one to three words each, at most ${MAX_TAG_SUGGESTIONS} tags.`,
    'Answer only with JSON in this form: {"tags": [{"label": "...", "group": one of ' + SUGGESTION_GROUPS.join('|') + ', "unsure": true or false}]}.',
  ].filter(Boolean).join(' ');
}

const norm = (text: string) => text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : null;
  } catch { return null; }
}

/** Plain text only: no markup or links, collapsed spaces, limited length. Null if nothing usable is left. */
export function plainText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/<[^>]*>/g, '').replace(/https?:\/\/\S+|www\.\S+/gi, '').replace(/[`*_#>{}[\]\\]/g, '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Keep only usable, new suggestions. Null means the answer was not the expected shape (an empty list is a valid answer). */
export function parseTagSuggestions(text: string, context: Pick<TagContext, 'personTags' | 'dismissed' | 'ownSpecies'>): TagSuggestion[] | null {
  const record = parseJson(text);
  if (!record || !Array.isArray(record.tags)) return null;
  const taken = new Set([...context.personTags, ...(context.dismissed ?? [])].map(norm));
  const own = context.ownSpecies ? norm(context.ownSpecies) : '';
  const out: TagSuggestion[] = [];
  for (const item of record.tags) {
    if (!item || typeof item !== 'object') continue;
    const { label, group, unsure } = item as Record<string, unknown>;
    // A tag is plain words: anything with markup, a link or a long run is not a tag.
    const raw = typeof label === 'string' ? label : '';
    if (/[<>]|https?:|www\./i.test(raw) || raw.length > MAX_TAG_LENGTH) continue;
    const clean = cleanTag(raw);
    if (!clean || clean.length > MAX_TAG_LENGTH || !(SUGGESTION_GROUPS as readonly unknown[]).includes(group)) continue;
    const kind = group as SuggestionGroup;
    // The on-device species head (and the person) decide what the animal or aircraft is. The AI never offers another answer.
    if (kind === 'type' && own) continue;
    if (taken.has(norm(clean)) || out.some((s) => norm(s.label) === norm(clean))) continue;
    out.push({ label: clean, group: kind, maybe: kind === 'type' || unsure !== false });
    if (out.length >= MAX_TAG_SUGGESTIONS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Captions.

export const MAX_CAPTION = 280;
export const MAX_HASHTAGS = 5;
export const MAX_ALT_TEXT = 250;

/** The only facts a caption may state beyond what is plainly visible. Each is something the person typed or accepted. */
export interface CaptionFacts {
  /** An accepted tag or a name the person gave (for example a species). */
  subject?: string;
  place?: string;
  camera?: string;
  /** Anything else the person wants said, in their own words. */
  note?: string;
}

export interface CaptionContext { languageName: string; facts: CaptionFacts }

export interface CaptionDraft {
  caption: string;
  hashtags: string[];
  altText: string;
  /** Wording the AI said it was unsure of. The person sees these marked, and hashtags made from them are dropped. */
  uncertain: string[];
}

export const CAPTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['caption', 'hashtags', 'altText', 'unsure'],
  properties: {
    caption: { type: 'string' }, hashtags: { type: 'array', items: { type: 'string' } },
    altText: { type: 'string' }, unsure: { type: 'array', items: { type: 'string' } },
  },
} as const;

export function captionPrompt(context: CaptionContext): string {
  const { facts } = context;
  const given = [
    facts.subject ? `The photographer says the subject is: ${facts.subject}.` : '',
    facts.place ? `The photographer says it was taken at: ${facts.place}.` : '',
    facts.camera ? `The photographer says the camera details are: ${facts.camera}.` : '',
    facts.note ? `The photographer adds: ${facts.note}.` : '',
  ].filter(Boolean);
  return [
    'You are helping a photographer write a short caption to share this photo. Write what is plainly visible, warmly and simply.',
    `Write in ${context.languageName}. The caption is at most ${MAX_CAPTION} characters, plus up to ${MAX_HASHTAGS} short hashtags and one plain sentence of alt text for someone who cannot see the photo.`,
    ...(given.length ? given : ['The photographer has told you nothing else about this photo.']),
    'State a species, a place, a date or camera settings ONLY if the photographer said so above. Otherwise do not say it, and do not hint at it.',
    'If you describe something you are not sure of, put those exact words in "unsure". Never name or describe a particular person. No claims, no prices, no links.',
    'Answer only with JSON in this form: {"caption": "...", "hashtags": ["..."], "altText": "...", "unsure": ["..."]}.',
  ].join(' ');
}

const hashtag = (raw: unknown): string | null => {
  if (typeof raw !== 'string') return null;
  const word = raw.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
  return word && word.length <= 30 ? word : null;
};

/** Check a caption answer. Null when it is not the expected shape. */
export function parseCaption(text: string): CaptionDraft | null {
  const record = parseJson(text);
  if (!record) return null;
  const caption = plainText(record.caption, MAX_CAPTION);
  const altText = plainText(record.altText, MAX_ALT_TEXT);
  if (!caption || !altText) return null;
  const uncertain = (Array.isArray(record.unsure) ? record.unsure : []).flatMap((u) => { const t = plainText(u, 80); return t ? [t] : []; }).slice(0, 6);
  const unsureNorm = uncertain.map(norm);
  const seen = new Set<string>();
  const hashtags: string[] = [];
  for (const raw of Array.isArray(record.hashtags) ? record.hashtags : []) {
    const tag = hashtag(raw);
    if (!tag || seen.has(norm(tag))) continue;
    // A hashtag made from something the AI was unsure of would state it as fact: drop it.
    if (unsureNorm.some((u) => u.replace(/\s/g, '').includes(norm(tag)) || norm(tag).includes(u.replace(/\s/g, '')))) continue;
    seen.add(norm(tag));
    hashtags.push(tag);
    if (hashtags.length >= MAX_HASHTAGS) break;
  }
  return { caption, hashtags, altText, uncertain };
}

/** The text the person copies or saves beside the export: caption, then hashtags on their own line. Alt text is separate. */
export function captionAsText(draft: Pick<CaptionDraft, 'caption' | 'hashtags'>): string {
  const tags = draft.hashtags.map((t) => `#${t}`).join(' ');
  return tags ? `${draft.caption}\n\n${tags}` : draft.caption;
}
