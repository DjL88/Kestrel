/**
 * The one helper. From what the edited picture looks like (look.ts), the current recipe and the camera's ISO, it
 * writes a few plain suggestions, each with a one-line reason and one change that is one Undo step. Colour-vision
 * notes are part of the same list, in words, never a swatch alone.
 *
 * Rules (INFLIGHT-PLAN.md, Part 3): at most three are shown at once; "Not now" never comes back on its own; plain,
 * literal words, no exclamation marks; it says "may" where it is not sure, and colour notes say the colours themselves
 * are not a fault. Pure: no DOM, no model.
 */
import type { ColourConfusion, VisionMode } from './colourVision';
import type { PhotoLook } from './look';
import { RANGES, type Recipe, type SliderKey } from '../engine/types';

export const MAX_SHOWN = 3;

export type SuggestionKind = 'highlights' | 'shadows' | 'subject' | 'dark' | 'bright' | 'flat' | 'noise' | 'cast' | 'composition' | 'colour-vision' | 'soft';

export interface HelperSuggestion {
  id: SuggestionKind;
  title: string;
  reason: string;
  /** The change as a new recipe (one Undo step), or null for a note with only "OK". */
  apply: ((recipe: Recipe) => Recipe) | null;
  /** Label for the Undo history. */
  label: string;
  priority: number;
}

export interface HelperInput {
  look: PhotoLook;
  recipe: Recipe;
  iso?: number;
  noise?: number | null;
  vision: VisionMode;
  confusions: readonly ColourConfusion[];
  /** Share of the picture that is blue or teal (sky, water): a blue lean there is the scene, not a cast. */
  blueShare?: number;
  /** The subject's sharpness relative to the sharpest area, when known. */
  subjectSharpness?: number | null;
  /** Whether a subject was found with medium or high confidence. */
  subjectTrusted: boolean;
}

const pct = (share: number) => (share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`);
const add = (recipe: Recipe, key: SliderKey, delta: number): Recipe => {
  const [lo, hi] = RANGES[key];
  const value = Math.round(Math.min(hi, Math.max(lo, recipe.sliders[key] + delta)) * 100) / 100;
  return { ...recipe, sliders: { ...recipe.sliders, [key]: value } };
};

export function suggest(input: HelperInput): HelperSuggestion[] {
  const { look, recipe, iso, noise, vision, confusions, blueShare = 0 } = input;
  const s = recipe.sliders;
  const out: HelperSuggestion[] = [];
  const lowKey = look.clippedShadows > 0.25
    || (look.subjectL !== null && look.backgroundL !== null && look.subjectL >= 0.4 && look.backgroundL < look.subjectL - 0.15);

  if (look.clippedHighlights > 0.008 && s.highlights > -0.9) {
    out.push({
      id: 'highlights', priority: 90, label: 'Highlights recovered',
      title: 'Bring back detail in the brightest parts.',
      reason: `${pct(look.clippedHighlights)} of the picture is pure white and has no detail.`,
      apply: (r) => add(r, 'highlights', -0.35),
    });
  }

  if (input.subjectTrusted && look.subjectL !== null && look.backgroundL !== null && look.subjectL < look.backgroundL - 0.1 && look.subjectL < 0.55) {
    out.push({
      id: 'subject', priority: 80, label: 'Subject brightened',
      title: 'Brighten the subject by about a third of a stop, background unchanged.',
      reason: `The subject is darker than its background (${Math.round(look.subjectL * 100)} against ${Math.round(look.backgroundL * 100)} on a 0 to 100 scale).`,
      apply: (r) => ({ ...r, subject: { exposure: Math.round(((r.subject?.exposure ?? 0) + 0.33) * 100) / 100, texture: r.subject?.texture ?? 0 } }),
    });
  } else if (!lowKey && look.meanL < 0.38 && look.highL < 0.85 && look.clippedHighlights < 0.002) {
    out.push({
      id: 'dark', priority: 70, label: 'Brightened',
      title: 'Brighten the picture by about half a stop.',
      reason: `The picture is dark overall and its brightest parts sit well below white (${Math.round(look.highL * 100)} of 100).`,
      apply: (r) => add(r, 'exposure', 0.5),
    });
  } else if (look.meanL > 0.8 && look.lowL > 0.35) {
    out.push({
      id: 'bright', priority: 65, label: 'Darkened',
      title: 'Darken the picture by about a third of a stop.',
      reason: `The picture is bright overall and has no real darks (darkest parts ${Math.round(look.lowL * 100)} of 100).`,
      apply: (r) => add(r, 'exposure', -0.33),
    });
  }

  if (!lowKey && look.clippedShadows > 0.02 && s.shadows < 0.8) {
    out.push({
      id: 'shadows', priority: 60, label: 'Shadows lifted',
      title: 'Lift the deepest shadows a little.',
      reason: `${pct(look.clippedShadows)} of the picture is pure black and has no detail.`,
      apply: (r) => add(r, 'shadows', 0.25),
    });
  }

  if (typeof noise === 'number' && Number.isFinite(noise) && (noise > 3 || (iso ?? 0) >= 6400) && s.noise < 0.6) {
    out.push({
      id: 'noise', priority: 55, label: 'Noise reduced',
      title: 'Reduce noise a little more, keeping fine detail.',
      reason: iso ? `Grain is visible in smooth areas at ISO ${iso.toLocaleString('en-GB')}.` : 'Grain is visible in smooth areas.',
      apply: (r) => add(add(r, 'noise', 0.2), 'colourNoise', 0.15),
    });
  }

  const range = look.highL - look.lowL;
  if (range < 0.5 && look.clippedHighlights < 0.002 && look.clippedShadows < 0.002 && s.contrast < 0.5) {
    out.push({
      id: 'flat', priority: 45, label: 'Contrast added',
      title: 'Add a little contrast.',
      reason: `Darks and lights are close together (they span ${Math.round(range * 100)} of 100), so the picture may look flat.`,
      apply: (r) => add(r, 'contrast', 0.2),
    });
  }

  const cast = look.neutralCast;
  const cool = cast.b < 0;
  if (cast.share > 0.05 && Math.abs(cast.b) > (cool ? 0.015 : 0.025) && !(cool && blueShare > 0.25)) {
    out.push({
      id: 'cast', priority: 40, label: cool ? 'Warmed' : 'Cooled',
      title: cool ? 'Warm the colour slightly.' : 'Cool the colour slightly.',
      reason: `Areas that are probably grey or white lean ${cool ? 'blue' : 'yellow'}. If the light really was ${cool ? 'cool' : 'warm'}, leave it.`,
      apply: (r) => add(r, 'temperature', cool ? 0.12 : -0.12),
    });
  }

  if (input.subjectSharpness != null && input.subjectSharpness < 0.5) {
    out.push({
      id: 'soft', priority: 35, label: '',
      title: 'The subject may be a little soft.',
      reason: 'Other parts of the picture are sharper than the subject. Editing cannot add detail that is not there; a sharper frame from the same burst may be better.',
      apply: null,
    });
  }

  const centre = look.subjectCentre;
  if (input.subjectTrusted && centre && look.subjectShare > 0.01 && look.subjectShare < 0.15 && Math.abs(centre.x - 0.5) < 0.06 && Math.abs(centre.y - 0.5) < 0.06) {
    out.push({
      id: 'composition', priority: 20, label: '',
      title: 'Consider a crop that puts the subject on a third line.',
      reason: 'The subject is small and right in the middle; space in the direction it faces can give it room. Formats on Export can frame it for you.',
      apply: null,
    });
  }

  if (vision !== 'off' && confusions.length > 0) {
    const c = confusions[0];
    out.push({
      id: 'colour-vision', priority: 50, label: '',
      title: `The ${c.first.family} and ${c.second.family} areas may look alike with ${vision} colour vision.`,
      reason: `They cover ${pct(c.first.share)} and ${pct(c.second.share)} of the picture. The colours themselves are not a fault; this says how they may look. "Colour overlap" hatches them on the photo.`,
      apply: null,
    });
  }

  return out.sort((p, q) => q.priority - p.priority);
}

export function shownSuggestions(all: readonly HelperSuggestion[], setAside: ReadonlySet<string>): { shown: HelperSuggestion[]; more: number } {
  const open = all.filter((s) => !setAside.has(s.id));
  return { shown: open.slice(0, MAX_SHOWN), more: Math.max(0, open.length - MAX_SHOWN) };
}
