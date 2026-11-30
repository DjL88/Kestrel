import type { CollageBackground } from './collageBackground';
import { DEFAULT_LAYOUT_MARGIN, type CustomFrame, type CustomLayout } from './collageCustom';

/**
 * Built-in collage templates for Share › Collage. A template is a layout plus a style (gap, background, overlay rows);
 * filling it assigns picks to its frames. Overlay rows are placeholders for text the UI will add later, named by key.
 * Season suggestions use capture dates only: a photo without a readable date is never guessed into a season.
 */

export type CollageTemplateId = 'four-seasons' | 'staggered-four' | 'before-after';
export type FrameRole = 'spring' | 'summer' | 'autumn' | 'winter' | 'before' | 'after' | 'any';

export interface OverlayRowPlaceholder {
  /** Which frame the row sits on, or null for the page. */
  frameIndex: number | null;
  /** Where in the frame or page: a band along the top or bottom. */
  band: 'top' | 'bottom';
  /** Text key the UI fills (for example a season name); the template never carries the text itself. */
  textKey: string;
}

export interface CollageTemplateStyle {
  /** Gap between frames, in page percent. */
  gap: number;
  background: CollageBackground;
  overlayRows: OverlayRowPlaceholder[];
}

export interface CollageTemplateDefinition {
  id: CollageTemplateId;
  nameKey: string;
  descriptionKey: string;
  /** The page shape the template is drawn for (width ÷ height). */
  aspect: number;
  /** Frames in page percent; role says what belongs in each. */
  frames: { x: number; y: number; w: number; h: number; role: FrameRole }[];
  style: CollageTemplateStyle;
}

const white: CollageBackground = { kind: 'colour', colour: '#ffffff' };

export const COLLAGE_TEMPLATE_DEFINITIONS: Record<CollageTemplateId, CollageTemplateDefinition> = {
  'four-seasons': {
    id: 'four-seasons', nameKey: 'collage.template.fourSeasons.name', descriptionKey: 'collage.template.fourSeasons.description',
    aspect: 1,
    frames: [
      { x: 4, y: 4, w: 45, h: 45, role: 'spring' }, { x: 51, y: 4, w: 45, h: 45, role: 'summer' },
      { x: 4, y: 51, w: 45, h: 45, role: 'autumn' }, { x: 51, y: 51, w: 45, h: 45, role: 'winter' },
    ],
    style: { gap: 2, background: white, overlayRows: [
      { frameIndex: 0, band: 'bottom', textKey: 'collage.season.spring' }, { frameIndex: 1, band: 'bottom', textKey: 'collage.season.summer' },
      { frameIndex: 2, band: 'bottom', textKey: 'collage.season.autumn' }, { frameIndex: 3, band: 'bottom', textKey: 'collage.season.winter' },
    ] },
  },
  // Social portrait (4:5). Two columns offset by half a frame so the eye zig-zags down the page.
  'staggered-four': {
    id: 'staggered-four', nameKey: 'collage.template.staggeredFour.name', descriptionKey: 'collage.template.staggeredFour.description',
    aspect: 4 / 5,
    frames: [
      { x: 4, y: 4, w: 45, h: 42, role: 'any' }, { x: 51, y: 14, w: 45, h: 42, role: 'any' },
      { x: 4, y: 48, w: 45, h: 42, role: 'any' }, { x: 51, y: 58, w: 45, h: 38, role: 'any' },
    ],
    style: { gap: 2, background: white, overlayRows: [] },
  },
  'before-after': {
    id: 'before-after', nameKey: 'collage.template.beforeAfter.name', descriptionKey: 'collage.template.beforeAfter.description',
    aspect: 16 / 9,
    frames: [{ x: 3, y: 6, w: 46, h: 88, role: 'before' }, { x: 51, y: 6, w: 46, h: 88, role: 'after' }],
    style: { gap: 2, background: { kind: 'colour', colour: '#202020' }, overlayRows: [
      { frameIndex: 0, band: 'top', textKey: 'collage.beforeAfter.before' }, { frameIndex: 1, band: 'top', textKey: 'collage.beforeAfter.after' },
    ] },
  },
};
export const COLLAGE_TEMPLATE_IDS = Object.keys(COLLAGE_TEMPLATE_DEFINITIONS) as CollageTemplateId[];

let sequence = 0;
const nextId = () => `tframe-${++sequence}-${Date.now().toString(36)}`;

export interface FilledTemplate {
  templateId: CollageTemplateId;
  layout: CustomLayout;
  style: CollageTemplateStyle;
  roles: FrameRole[];
  /** Picks that did not fit, returned so nothing is dropped without the caller knowing. */
  unplaced: string[];
  /** Frame indexes left empty. */
  emptyFrames: number[];
}

/** Fill a template: picks[i] goes in frame i (null leaves it empty). Extra picks are returned as unplaced. */
export function fillTemplate(id: CollageTemplateId, picks: readonly (string | null)[]): FilledTemplate {
  const def = COLLAGE_TEMPLATE_DEFINITIONS[id];
  const frames: CustomFrame[] = def.frames.map((f, i) => ({ id: nextId(), photoId: picks[i] ?? null, rotation: 0, x: f.x, y: f.y, w: f.w, h: f.h }));
  return {
    templateId: id,
    layout: { version: 1, aspect: def.aspect, margin: DEFAULT_LAYOUT_MARGIN, frames },
    style: structuredClone(def.style),
    roles: def.frames.map((f) => f.role),
    unplaced: picks.slice(def.frames.length).filter((p): p is string => typeof p === 'string'),
    emptyFrames: frames.flatMap((f, i) => (f.photoId === null ? [i] : [])),
  };
}

/* ── Four seasons, same place ────────────────────────────────────────────────────────────────────────────────────── */

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];
export type Hemisphere = 'north' | 'south';

export interface DatedPick {
  photoId: string;
  /** Capture time as recorded (EXIF-style local `YYYY-MM-DD[ T]HH:MM:SS` or ISO); null when unknown. */
  capturedAt: string | null;
}

/** Month (1–12) and day from the recorded capture text, without time-zone shifting. Null when it cannot be read. */
export function captureMonthDay(capturedAt: string | null | undefined): { month: number; day: number } | null {
  if (typeof capturedAt !== 'string') return null;
  const m = /^(\d{4})[-:](\d{2})[-:](\d{2})/.exec(capturedAt.trim());
  if (!m) return null;
  const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
  if (year < 1826 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day };
}

/** Meteorological season of a month in a hemisphere. */
export function seasonOfMonth(month: number, hemisphere: Hemisphere): Season {
  const northern: Season = month >= 3 && month <= 5 ? 'spring' : month >= 6 && month <= 8 ? 'summer' : month >= 9 && month <= 11 ? 'autumn' : 'winter';
  if (hemisphere === 'north') return northern;
  return ({ spring: 'autumn', summer: 'winter', autumn: 'spring', winter: 'summer' } as const)[northern];
}

export interface SeasonSuggestion {
  season: Season;
  photoId: string | null;
  /** Other dated candidates in the same season, best first. */
  alternatives: string[];
  reasonKey: 'collage.seasons.suggested' | 'collage.seasons.noPhotoThisSeason';
}
export interface SeasonSuggestions {
  hemisphere: Hemisphere;
  seasons: SeasonSuggestion[];
  /** Photos with no readable capture date: kept for the person to place by hand, never assigned a season. */
  undated: string[];
}

/** Days from a month/day to the middle of its season (the 15th of the season's middle month), wrapping the year. */
function distanceToSeasonMiddle(month: number, day: number, hemisphere: Hemisphere): number {
  const season = seasonOfMonth(month, hemisphere);
  const middleMonth = { spring: 4, summer: 7, autumn: 10, winter: 1 }[hemisphere === 'north' ? season
    : ({ spring: 'autumn', summer: 'winter', autumn: 'spring', winter: 'summer' } as const)[season]];
  const dayOfYear = (mo: number, d: number) => (mo - 1) * 30.44 + d;
  const raw = Math.abs(dayOfYear(month, day) - dayOfYear(middleMonth, 15));
  return Math.min(raw, 365.25 - raw);
}

/**
 * Suggest one pick per season from the chosen photos by capture date: the photo closest to the middle of each season,
 * ties kept in the order given. A season with no dated photo stays empty; undated photos are listed, not guessed.
 */
export function suggestSeasonPicks(photos: readonly DatedPick[], hemisphere: Hemisphere = 'north'): SeasonSuggestions {
  const undated: string[] = [];
  const bySeason = new Map<Season, { id: string; distance: number; order: number }[]>();
  photos.forEach((p, order) => {
    const md = captureMonthDay(p.capturedAt);
    if (!md) { undated.push(p.photoId); return; }
    const season = seasonOfMonth(md.month, hemisphere);
    const list = bySeason.get(season) ?? [];
    list.push({ id: p.photoId, distance: distanceToSeasonMiddle(md.month, md.day, hemisphere), order });
    bySeason.set(season, list);
  });
  const seasons = SEASONS.map((season): SeasonSuggestion => {
    const ranked = (bySeason.get(season) ?? []).sort((a, b) => a.distance - b.distance || a.order - b.order).map((c) => c.id);
    return ranked.length
      ? { season, photoId: ranked[0], alternatives: ranked.slice(1), reasonKey: 'collage.seasons.suggested' }
      : { season, photoId: null, alternatives: [], reasonKey: 'collage.seasons.noPhotoThisSeason' };
  });
  return { hemisphere, seasons, undated };
}

/** Fill "Four seasons, same place" from suggestions (frames are spring, summer, autumn, winter in order). */
export function fillFourSeasons(suggestions: SeasonSuggestions): FilledTemplate {
  return fillTemplate('four-seasons', SEASONS.map((s) => suggestions.seasons.find((x) => x.season === s)?.photoId ?? null));
}
