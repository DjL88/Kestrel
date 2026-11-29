/**
 * InFlight V4: the one helper. From what the edited picture looks like (photoLook.ts), the current recipe and the
 * camera's ISO, it writes a few plain suggestions, each with a one-line reason and one change that is one Undo step.
 * Colour-vision notes are part of the same list, in words, never a swatch alone.
 *
 * Rules (INFLIGHT-PLAN.md, Part 3): at most three are shown at once; "Not now" never comes back on its own; plain,
 * literal words, no exclamation marks; a suggestion never overstates (it says "may", and colour notes say the colours
 * themselves are not a fault). Pure: no DOM, no model.
 */
import type { PhotoEdit } from './photoEdits';
import type { ColourFamily } from './colourCheck';
import type { ColourConfusion, VisionMode } from './colourVision';
import type { PhotoLook } from './photoLook';

export const MAX_SHOWN = 3;
/** One exposure unit in the recipe is 0.4 EV (src/core/autoDevelop.ts). */
export const EV_PER_UNIT = 0.4;
export const SUBJECT_MASK_ID = 'auto-subject';

export type SuggestionKind = 'highlights' | 'shadows' | 'subject' | 'dark' | 'bright' | 'flat' | 'noise' | 'cast' | 'composition' | 'colour-vision';

export interface HelperSuggestion {
  id: SuggestionKind;
  /** What to do, one line. */
  title: string;
  /** Why, one line, with the number behind it. */
  reason: string;
  /** The change, as one recipe patch (one Undo step), or null for a note with only "OK". */
  patch: Partial<PhotoEdit> | null;
  /** Higher shows first. */
  priority: number;
}

export interface HelperInput {
  look: PhotoLook;
  recipe: PhotoEdit;
  iso?: number;
  /** Measured noise sigma (8-bit) from the cull measures, when known. */
  noise?: number | null;
  vision: VisionMode;
  confusions: readonly ColourConfusion[];
  /** Share of the picture that is blue (sky or water), when known: a blue lean there is the scene, not a cast. */
  blueShare?: number;
}

const FAMILY_WORDS: Record<ColourFamily, string> = {
  red: 'red', orange: 'orange', brown: 'brown', yellow: 'yellow', lime: 'yellow-green', green: 'green', teal: 'teal',
  blue: 'blue', purple: 'purple', pink: 'pink', grey: 'grey', black: 'black', white: 'white',
};

const pct = (share: number) => (share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`);
const clampTone = (v: number) => Math.round(Math.min(2, Math.max(-2, v)) * 100) / 100;
const clampExposure = (v: number) => Math.round(Math.min(5, Math.max(-5, v)) * 100) / 100;
const num = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Every suggestion that applies, best first (the UI shows the first `MAX_SHOWN` that the person has not set aside). */
export function suggest({ look, recipe, iso, noise, vision, confusions, blueShare = 0 }: HelperInput): HelperSuggestion[] {
  const out: HelperSuggestion[] = [];

  if (look.clippedHighlights > 0.008 && num(recipe.highlights) > -1.6) {
    out.push({
      id: 'highlights', priority: 90,
      title: 'Bring back detail in the brightest parts.',
      reason: `${pct(look.clippedHighlights)} of the picture is pure white and has no detail.`,
      patch: { highlights: clampTone(num(recipe.highlights) - 0.4) },
    });
  }

  // A lit subject on a dark or black background is usually a choice (low key), not a fault: no brighten or lift then.
  const lowKey = look.clippedShadows > 0.25
    || (look.subjectL !== null && look.backgroundL !== null && look.subjectL >= 0.4 && look.backgroundL < look.subjectL - 0.15);
  const subjectMask = recipe.masks?.find((mask) => mask.id === SUBJECT_MASK_ID);
  if (look.subjectL !== null && look.backgroundL !== null && look.subjectL < look.backgroundL - 0.1 && look.subjectL < 0.55) {
    const lift = 0.75; // 0.3 EV
    out.push({
      id: 'subject', priority: 80,
      title: subjectMask ? 'Brighten the subject by about a third of a stop, background unchanged.' : 'Brighten the picture by about a third of a stop.',
      reason: `The subject is darker than its background (${Math.round(look.subjectL * 100)} against ${Math.round(look.backgroundL * 100)} on a 0 to 100 scale).`,
      patch: subjectMask
        ? { masks: recipe.masks!.map((mask) => mask.id !== SUBJECT_MASK_ID ? mask : { ...mask, edit: { ...mask.edit, exposure: clampExposure(num(mask.edit.exposure) + lift) } }) }
        : { exposure: clampExposure(num(recipe.exposure) + lift) },
    });
  } else if (!lowKey && look.meanL < 0.38 && look.highL < 0.85 && look.clippedHighlights < 0.002) {
    out.push({
      id: 'dark', priority: 70,
      title: 'Brighten the picture by about half a stop.',
      reason: `The picture is dark overall and its brightest parts sit well below white (${Math.round(look.highL * 100)} of 100).`,
      patch: { exposure: clampExposure(num(recipe.exposure) + 1.25) },
    });
  } else if (look.meanL > 0.78 && look.lowL > 0.35) {
    out.push({
      id: 'bright', priority: 65,
      title: 'Darken the picture by about a third of a stop.',
      reason: `The picture is bright overall and has no real darks (darkest parts ${Math.round(look.lowL * 100)} of 100).`,
      patch: { exposure: clampExposure(num(recipe.exposure) - 0.75) },
    });
  }

  if (!lowKey && look.clippedShadows > 0.02 && num(recipe.shadows) < 1.6) {
    out.push({
      id: 'shadows', priority: 60,
      title: 'Lift the deepest shadows a little.',
      reason: `${pct(look.clippedShadows)} of the picture is pure black and has no detail.`,
      patch: { shadows: clampTone(num(recipe.shadows) + 0.3) },
    });
  }

  if (typeof noise === 'number' && Number.isFinite(noise) && ((iso ?? 0) >= 3200 || noise > 4) && num(recipe.denoiseOwn) < 1.2) {
    out.push({
      id: 'noise', priority: 55,
      title: 'Reduce noise, keeping fine detail.',
      reason: iso ? `Noise is visible at ISO ${iso.toLocaleString('en-GB')}.` : 'Noise is visible in smooth areas.',
      patch: { denoiseOwn: Math.round(Math.min(2, num(recipe.denoiseOwn) + 0.4) * 100) / 100 },
    });
  }

  const range = look.highL - look.lowL;
  if (range < 0.5 && look.clippedHighlights < 0.002 && look.clippedShadows < 0.002 && num(recipe.contrast) < 1) {
    out.push({
      id: 'flat', priority: 45,
      title: 'Add a little contrast.',
      reason: `Darks and lights are close together (they span ${Math.round(range * 100)} of 100), so the picture may look flat.`,
      patch: { contrast: clampTone(num(recipe.contrast) + 0.3) },
    });
  }

  const cast = look.neutralCast;
  const cool = cast.b < 0;
  // Clouds and haze under a big blue sky lean blue for real; only call it a cast when the sky is not most of the frame.
  if (cast.share > 0.05 && Math.abs(cast.b) > (cool ? 0.015 : 0.025) && !(cool && blueShare > 0.25)) {
    out.push({
      id: 'cast', priority: 40,
      title: cool ? 'Warm the colour slightly.' : 'Cool the colour slightly.',
      reason: `Areas that are probably grey or white lean ${cool ? 'blue' : 'yellow'}.`,
      patch: { warmth: Math.round(Math.min(1, Math.max(-1, num(recipe.warmth) + (cool ? 0.1 : -0.1))) * 100) / 100 },
    });
  }

  const centre = look.subjectCentre;
  if (centre && look.subjectShare > 0.01 && look.subjectShare < 0.15 && Math.abs(centre.x - 0.5) < 0.06 && Math.abs(centre.y - 0.5) < 0.06) {
    out.push({
      id: 'composition', priority: 20,
      title: 'Consider a crop that puts the subject on a third line.',
      reason: 'The subject is small and right in the middle; space in front of it can give it room to move.',
      patch: null,
    });
  }

  if (vision !== 'off' && confusions.length > 0) {
    const c = confusions[0];
    const kind = vision === 'red-green' ? 'red-green' : 'blue-yellow';
    out.push({
      id: 'colour-vision', priority: 50,
      title: `The ${FAMILY_WORDS[c.first.family]} and ${FAMILY_WORDS[c.second.family]} areas may look alike with ${kind} colour vision.`,
      reason: `They cover ${pct(c.first.share)} and ${pct(c.second.share)} of the picture. The colours themselves are not a fault; this says how they may look. Hatched on the photo when "Colour overlap" is on.`,
      patch: null,
    });
  }

  return out.sort((p, q) => q.priority - p.priority);
}

/** The ones to show: best first, skipping those set aside, at most `MAX_SHOWN`. */
export function shownSuggestions(all: readonly HelperSuggestion[], setAside: ReadonlySet<string>): { shown: HelperSuggestion[]; more: number } {
  const open = all.filter((s) => !setAside.has(s.id));
  return { shown: open.slice(0, MAX_SHOWN), more: Math.max(0, open.length - MAX_SHOWN) };
}
