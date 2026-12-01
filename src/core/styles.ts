/**
 * Styles: looks a person can apply to a photo, a bit like presets, but always reversible and always relative.
 *
 * A style is a set of small changes ("deltas") over the global sliders: exposure, brightness, tone, warmth and tint,
 * colour and vibrance, texture, clarity, dehaze, and optionally a gentle tone curve. The deltas are measured from
 * Kestrel's own neutral/camera develop plus the automatic edit, not from any camera's absolute numbers, so a style made
 * on one camera travels to another. A style never touches the crop, the person's own masks, the heal spots or the
 * original. A style may also carry AREA steps (subject, background, sky; styleAreas.ts), which it places as its own
 * masks, found again on each photo, and replaces as a whole.
 *
 * Order (defined, the same everywhere): the camera develop → Auto (with the person's own leaning, if any) → the style
 * (base + strength × delta, clamped to the renderer's ranges) → hand changes made after it. Applying is one call to the
 * engine, so it is one Undo step; changing the strength is one more.
 *
 * Three sources, kept apart and named on screen (never colour alone): built in (the subject guides in styleLibrary.ts),
 * mine (saved on this device), and community (a pack the owner approved, made from opt-in anonymised records by
 * tools/styles; see tools/styles/README.md). Everything here is pure: storage and files are the caller's.
 */
import type { CurvePoint } from './curveMixer';
import type { PhotoEdit } from './photoEdits';
import { STYLE_GUIDES, STYLE_SUBJECTS, type StyleSubject } from './styleLibrary';
import { cleanAreaSteps, type StyleAreaStep } from './styleAreas';

/** The sliders a style may move. Never masks, crop, heal, lens, denoise or sharpening (those depend on the photo). */
export const STYLE_KEYS = [
  'exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'warmth', 'tint', 'colour', 'vibrance', 'texture', 'clarity', 'dehaze',
] as const;
export type StyleKey = (typeof STYLE_KEYS)[number];
export type StyleDelta = Partial<Record<StyleKey, number>>;

/** How far a style may move each slider (a style is a leaning, not a rescue). Exposure is in V3 units of 0.4 EV. */
export const STYLE_DELTA_LIMITS: Readonly<Record<StyleKey, number>> = {
  exposure: 1, brightness: 1, contrast: 1.2, highlights: 1.2, shadows: 1.2, whites: 1.2, blacks: 1.2,
  warmth: 0.5, tint: 0.5, colour: 1.2, vibrance: 1.2, texture: 1.2, clarity: 1.2, dehaze: 0.5,
};

/** What the renderer and V3's sliders accept (src/v3/ui/sliders.ts, photoEdits.ts). A styled value never leaves these. */
export const STYLE_RESULT_RANGES: Readonly<Record<StyleKey, readonly [number, number]>> = {
  exposure: [-5, 5], brightness: [-2, 2], contrast: [-2, 2], highlights: [-2, 2], shadows: [-2, 2], whites: [-2, 2],
  blacks: [-2, 2], warmth: [-1, 1], tint: [-1, 1], colour: [-2, 2], vibrance: [-2, 2], texture: [-2, 2], clarity: [-2, 2],
  dehaze: [-1, 1],
};

/** 'library': a style someone shared to the Styles Library, reviewed before it is listed (sharedStyles.ts). */
export type StyleSource = 'built-in' | 'mine' | 'community' | 'library';
/**
 * 'birds' is a bird whose pose is not known (the pipeline does not say whether it is flying or perched, and Kestrel never
 * guesses): community styles for birds use it. The built-in guides keep their two bird genres.
 */
export const STYLE_GENRES = ['birds', ...STYLE_SUBJECTS] as const;
export type StyleGenre = 'birds' | StyleSubject;

export interface Style {
  id: string;
  name: string;
  source: StyleSource;
  /** The genres it was made for. Empty = any photo. */
  genres: StyleGenre[];
  delta: StyleDelta;
  /** An optional gentle tone curve (display values, 0..1), used only while the photo's own curve is straight. */
  curve?: CurvePoint[];
  /** Optional area steps (subject, background, sky), placed as the style's own masks (styleAreas.ts). */
  areas?: StyleAreaStep[];
  /** Community styles: how many people and photos stand behind it, rounded down to a coarse bucket. */
  people?: number;
  photos?: number;
}

const round = (n: number, places = 3) => Math.round(n * 10 ** places) / 10 ** places;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Known keys only, finite, clamped to the style limits, zeros dropped. */
export function cleanDelta(value: unknown): StyleDelta {
  const raw = isObj(value) ? value : {};
  const out: StyleDelta = {};
  for (const key of STYLE_KEYS) {
    const n = raw[key];
    if (typeof n !== 'number' || !Number.isFinite(n)) continue;
    const limit = STYLE_DELTA_LIMITS[key];
    const v = round(clamp(n, -limit, limit));
    if (v !== 0) out[key] = v;
  }
  return out;
}

/** A gentle curve: 2–8 points inside 0..1, x increasing, never more than 0.15 off the straight line. */
export function cleanCurve(value: unknown): CurvePoint[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > 8) return undefined;
  const points: CurvePoint[] = [];
  for (const p of value) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
    const x = clamp(p[0], 0, 1);
    const y = clamp(p[1], Math.max(0, x - 0.15), Math.min(1, x + 0.15));
    if (points.length && x <= points[points.length - 1][0]) return undefined;
    points.push([round(x), round(y)]);
  }
  return points.some(([x, y]) => Math.abs(x - y) > 1e-6) ? points : undefined;
}

const NAME_LIMIT = 40;
export const cleanStyleName = (name: unknown) => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, NAME_LIMIT) : '');
const sameName = (a: string, b: string) => a.toLocaleLowerCase('en-GB') === b.toLocaleLowerCase('en-GB');
const cleanGenres = (value: unknown): StyleGenre[] =>
  Array.isArray(value) ? [...new Set(value.filter((g): g is StyleGenre => (STYLE_GENRES as readonly string[]).includes(g as string)))] : [];

// ---------------------------------------------------------------- built in

/** The subject guides' styles (styleLibrary.ts), as deltas over Auto. Sharpening and denoise stay with the photo. */
export const BUILT_IN_STYLES: readonly Style[] = STYLE_GUIDES.flatMap((guide) => guide.styles.map((style) => ({
  id: `built-in:${guide.subject}:${style.id}`,
  name: style.name,
  source: 'built-in' as const,
  genres: [guide.subject],
  delta: cleanDelta(style.recipe),
})).filter((style) => Object.keys(style.delta).length > 0));

/**
 * Built-in styles with areas (owner, 1 Dec 2026), like Lightroom's masked presets. Each says what it does in words on
 * screen (stylesAreaWords in the UI); the sky is approximate (the top of the frame, bright parts), never recognised.
 * Their names and summaries are i18n keys: `styleArea<Name>` and `styleArea<Name>Summary` (src/i18n/areas/v3/styleAreas.ts).
 */
export const AREA_STYLES: readonly Style[] = [
  {
    id: 'built-in:areas:dramatic-sky', name: 'Dramatic sky', source: 'built-in', genres: ['landscape', 'golden-hour', 'architecture'],
    delta: { clarity: 0.15, dehaze: 0.1 },
    areas: [{ area: 'sky', edit: { exposure: -0.45, highlights: -0.4, contrast: 0.3, clarity: 0.3, vibrance: 0.2 } }],
  },
  {
    id: 'built-in:areas:subject-pop', name: 'Subject pop', source: 'built-in', genres: ['birds', 'perched-birds', 'birds-in-flight', 'mammals', 'portrait', 'macro'],
    delta: {},
    areas: [
      { area: 'subject', edit: { exposure: 0.15, texture: 0.3, clarity: 0.15 } },
      { area: 'background', edit: { exposure: -0.35, clarity: -0.1 } },
    ],
  },
  {
    id: 'built-in:areas:soft-background', name: 'Soft background', source: 'built-in', genres: ['birds', 'perched-birds', 'mammals', 'portrait', 'macro'],
    delta: {},
    areas: [{ area: 'background', edit: { texture: -0.5, clarity: -0.4, contrast: -0.15 } }],
  },
];

/** One-line summaries of the built-in styles, by id, in British English (the guide's own sentence). */
export const BUILT_IN_SUMMARIES: Readonly<Record<string, string>> = Object.fromEntries(
  STYLE_GUIDES.flatMap((guide) => guide.styles.map((style) => [`built-in:${guide.subject}:${style.id}`, style.summary])),
);

// ---------------------------------------------------------------- genre

/**
 * The genres that fit a photo, from what the pipeline found (src/core/subjectKinds.ts kind, and its labels). A bird
 * is 'birds' first (its pose is not known) and both bird guides after, unless a label says it is flying; an unknown kind gives none (nothing is guessed).
 */
export function genresForPhoto(kind: string | null | undefined, labels: readonly string[] = []): StyleGenre[] {
  const text = labels.join(' ').toLowerCase();
  const flying = /\b(flight|flying|in-flight)\b/.test(text);
  switch (kind) {
    case 'bird': return flying ? ['birds-in-flight', 'birds', 'perched-birds'] : ['birds', 'perched-birds', 'birds-in-flight'];
    case 'mammal': case 'animal': case 'dog': case 'cat': case 'horse': return ['mammals'];
    case 'insect': case 'butterfly': case 'flower': case 'plant': return ['macro'];
    case 'aircraft': case 'helicopter': case 'vehicle': return ['aircraft-motorsport'];
    case 'person': return ['portrait'];
    case 'landscape': case 'seascape': case 'sky': return /\b(sunset|sunrise|golden)\b/.test(text) ? ['golden-hour', 'landscape'] : ['landscape', 'golden-hour'];
    case 'night-sky': return ['night-astro'];
    case 'building': return ['architecture'];
    default: return [];
  }
}

/** Styles in the order the panel shows them: this photo's genres first (in genre order), then the rest, mine first. */
export function orderStyles(styles: readonly Style[], genres: readonly StyleGenre[]): { forPhoto: Style[]; others: Style[] } {
  const rank = (style: Style) => {
    const at = style.genres.map((g) => genres.indexOf(g)).filter((i) => i >= 0);
    return at.length ? Math.min(...at) : -1;
  };
  const sourceRank: Record<StyleSource, number> = { mine: 0, community: 1, library: 2, 'built-in': 3 };
  const forPhoto = styles.filter((s) => rank(s) >= 0)
    .sort((a, b) => rank(a) - rank(b) || sourceRank[a.source] - sourceRank[b.source]);
  const others = styles.filter((s) => rank(s) < 0).sort((a, b) => sourceRank[a.source] - sourceRank[b.source]);
  return { forPhoto, others };
}

// ---------------------------------------------------------------- applying

/** The slider values a style starts from: the photo's current values for the keys it moves (absent = 0). */
export interface StyleBase { values: StyleDelta; curve?: CurvePoint[] }
/** What is remembered while a style is on a photo, so Strength recomputes from the same base (never compounds). */
export interface AppliedStyle { styleId: string; strength: number; base: StyleBase }

const valueOf = (recipe: PhotoEdit | null | undefined, key: StyleKey): number => {
  const v = recipe ? (recipe as unknown as Record<string, unknown>)[key] : undefined;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};
const isStraight = (curve: CurvePoint[] | undefined) => !curve || curve.every(([x, y]) => Math.abs(x - y) < 1e-6);

export function baseFor(recipe: PhotoEdit | null | undefined, style: Style): StyleBase {
  const values: StyleDelta = {};
  for (const key of Object.keys(style.delta) as StyleKey[]) values[key] = valueOf(recipe, key);
  return style.curve ? { values, curve: recipe?.curve ? recipe.curve.map(([x, y]) => [x, y] as CurvePoint) : undefined } : { values };
}

/**
 * The one patch that puts `style` on a photo at `strength` (0..1) from `base`: each value is base + strength × delta,
 * clamped to the renderer's range and rounded to the slider step. A style curve is blended in from straight, and only
 * when the photo's own curve was straight (a curve the person drew is never replaced). Strength 0 gives the base back.
 */
export function styledPatch(base: StyleBase, style: Style, strength: number): Partial<PhotoEdit> {
  const s = clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(style.delta) as StyleKey[]) {
    const [lo, hi] = STYLE_RESULT_RANGES[key];
    patch[key] = round(clamp((base.values[key] ?? 0) + s * (style.delta[key] ?? 0), lo, hi));
  }
  if (style.curve && isStraight(base.curve)) {
    patch.curve = s === 0 ? base.curve : style.curve.map(([x, y]) => [x, round(x + s * (y - x))] as CurvePoint);
  }
  return patch as Partial<PhotoEdit>;
}

/** True while the photo still shows exactly what `applied` put there (no hand change to those sliders since). */
export function stillApplied(applied: AppliedStyle, style: Style, recipe: PhotoEdit | null | undefined): boolean {
  const expected = styledPatch(applied.base, style, applied.strength) as Record<string, unknown>;
  for (const key of Object.keys(style.delta) as StyleKey[]) {
    if (Math.abs(valueOf(recipe, key) - (expected[key] as number)) > 1e-3) return false;
  }
  return true;
}

/**
 * Apply or re-strength a style. When the same style is still on the photo, the strength is recomputed from its
 * remembered base; otherwise the photo's current values become the base (so the style goes on top of everything).
 */
export function applyStyle(recipe: PhotoEdit | null | undefined, style: Style, strength: number, applied: AppliedStyle | null):
  { patch: Partial<PhotoEdit>; applied: AppliedStyle } {
  const base = applied && applied.styleId === style.id && stillApplied(applied, style, recipe) ? applied.base : baseFor(recipe, style);
  const s = clamp(Number.isFinite(strength) ? strength : 0, 0, 1);
  return { patch: styledPatch(base, style, s), applied: { styleId: style.id, strength: s, base } };
}

/**
 * A style from a photo's edit: what the person's recipe adds over `baseline` (Auto at its strength, or neutral when
 * there was no Auto) on the style sliders. Null when nothing differs enough to be a style.
 */
export function deltaFromEdit(recipe: PhotoEdit | null | undefined, baseline: PhotoEdit | null | undefined): StyleDelta | null {
  const raw: Record<string, number> = {};
  for (const key of STYLE_KEYS) raw[key] = valueOf(recipe, key) - valueOf(baseline, key);
  const delta = cleanDelta(Object.fromEntries(Object.entries(raw).filter(([, v]) => Math.abs(v) >= 0.02)));
  return Object.keys(delta).length ? delta : null;
}

/** Auto's recipe at the strength shown, as the baseline a saved style is measured from (style keys only). */
export function autoBaseline(auto: PhotoEdit | null | undefined, strength: number): PhotoEdit {
  const out: Record<string, number> = { exposure: 0, warmth: 0, colour: 0 };
  const s = clamp(Number.isFinite(strength) ? strength : 1, 0, 1);
  for (const key of STYLE_KEYS) out[key] = valueOf(auto, key) * s;
  return out as unknown as PhotoEdit;
}

/** Only the style sliders (and curve) of a recipe: enough for a small preview without masks, heal or denoise. */
export function previewRecipe(recipe: PhotoEdit | null | undefined, patch: Partial<PhotoEdit>): PhotoEdit {
  const out: Record<string, unknown> = { exposure: 0, warmth: 0, colour: 0 };
  for (const key of STYLE_KEYS) out[key] = valueOf(recipe, key);
  if (recipe?.curve) out.curve = recipe.curve;
  return { ...(out as unknown as PhotoEdit), ...patch };
}

// ---------------------------------------------------------------- my styles (kept on this device)

export const MAX_MY_STYLES = 60;
export const STYLES_FILE_FORMAT = 'kestrel-styles';
export const STYLES_FILE_VERSION = 1;

/** One style from untrusted JSON (a file, a pack, the Library): every value checked and clamped; null when unusable. */
export function readStyle(item: unknown, source: StyleSource): Style | null {
  if (!isObj(item)) return null;
  const name = cleanStyleName(item.name);
  const id = typeof item.id === 'string' && /^[A-Za-z0-9_:-]{1,60}$/.test(item.id) ? item.id : null;
  const delta = cleanDelta(item.delta);
  const curve = cleanCurve(item.curve);
  const areas = cleanAreaSteps(item.areas);
  if (!name || !id || (!Object.keys(delta).length && !curve && !areas.length)) return null;
  const style: Style = { id, name, source, genres: cleanGenres(item.genres), delta };
  if (curve) style.curve = curve;
  if (areas.length) style.areas = areas;
  return style;
}

/** Styles kept on this device. Anything corrupt, duplicated or past the limit is left out rather than crashing. */
export function parseMyStyles(json: string | null): Style[] {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    const kept: Style[] = [];
    for (const item of list) {
      const style = readStyle(item, 'mine');
      if (style && kept.length < MAX_MY_STYLES && !kept.some((o) => o.id === style.id || sameName(o.name, style.name))) kept.push(style);
    }
    return kept;
  } catch {
    return [];
  }
}

export const serialiseMyStyles = (list: readonly Style[]) =>
  JSON.stringify(list.map(({ id, name, genres, delta, curve, areas }) => ({ id, name, genres, delta, ...(curve ? { curve } : {}), ...(areas?.length ? { areas } : {}) })));

/** Save a style. The same name (any case) replaces that style's look and keeps its id. Null: no name, no look, or full. */
export function saveMyStyle(list: readonly Style[], name: string, delta: unknown, genres: readonly StyleGenre[], id: string, curve?: unknown, areas?: unknown): Style[] | null {
  const clean = cleanStyleName(name);
  const kept = cleanDelta(delta);
  const keptCurve = cleanCurve(curve);
  const keptAreas = cleanAreaSteps(areas);
  if (!clean || (!Object.keys(kept).length && !keptCurve && !keptAreas.length)) return null;
  const style: Style = {
    id, name: clean, source: 'mine', genres: cleanGenres(genres), delta: kept, ...(keptCurve ? { curve: keptCurve } : {}), ...(keptAreas.length ? { areas: keptAreas } : {}),
  };
  const at = list.findIndex((s) => sameName(s.name, clean));
  if (at !== -1) return list.map((s, i) => (i === at ? { ...style, id: s.id } : s));
  if (list.length >= MAX_MY_STYLES) return null;
  return [...list, style];
}

/** Rename. Refused (null) when the name is empty or another of your styles already has it. */
export function renameMyStyle(list: readonly Style[], id: string, name: string): Style[] | null {
  const clean = cleanStyleName(name);
  if (!clean || !list.some((s) => s.id === id)) return null;
  if (list.some((s) => s.id !== id && sameName(s.name, clean))) return null;
  return list.map((s) => (s.id === id ? { ...s, name: clean } : s));
}

export const removeMyStyle = (list: readonly Style[], id: string): Style[] => list.filter((s) => s.id !== id);

/** A small readable file of names and slider numbers only, to move styles between devices or people. */
export function exportMyStyles(list: readonly Style[]): string {
  return JSON.stringify({
    format: STYLES_FILE_FORMAT, version: STYLES_FILE_VERSION,
    styles: list.map(({ name, genres, delta, curve, areas }) => ({ name, genres, delta, ...(curve ? { curve } : {}), ...(areas?.length ? { areas } : {}) })),
  }, null, 2);
}

export interface StylesImport { styles: Style[]; added: number; replaced: number; skipped: number; error?: 'unreadable' | 'not-styles' | 'newer' }

/** Read a styles file into your list. Every value is checked and clamped; nothing changes on any error. */
export function importMyStyles(list: readonly Style[], text: string, makeId: () => string): StylesImport {
  const none = (error: StylesImport['error']): StylesImport => ({ styles: [...list], added: 0, replaced: 0, skipped: 0, error });
  let data: unknown;
  try { data = JSON.parse(text); } catch { return none('unreadable'); }
  if (!isObj(data) || data.format !== STYLES_FILE_FORMAT || !Array.isArray(data.styles)) return none('not-styles');
  if (typeof data.version !== 'number' || data.version > STYLES_FILE_VERSION) return none('newer');
  let next: Style[] = [...list];
  let added = 0, replaced = 0, skipped = 0;
  for (const item of data.styles) {
    const name = cleanStyleName(isObj(item) ? item.name : null);
    const existed = next.some((s) => sameName(s.name, name));
    const saved = isObj(item) ? saveMyStyle(next, name, item.delta, cleanGenres(item.genres), makeId(), item.curve, item.areas) : null;
    if (!saved) { skipped += 1; continue; }
    next = saved;
    if (existed) replaced += 1; else added += 1;
  }
  return { styles: next, added, replaced, skipped };
}

// ---------------------------------------------------------------- community styles pack

export const STYLES_PACK_FORMAT = 'kestrel-styles-pack';
export const STYLES_PACK_VERSION = 1;
/** The publishing bar a pack must state (tools/styles/privacy.py). A pack below it is refused by the app as well. */
export const PACK_MIN_PEOPLE = 25;

export interface StylesPack { revision: number; day: string; styles: Style[] }

/**
 * A community styles pack, after the transport has checked its publisher signature and SHA-256 (dataUpdateManifest.ts,
 * kind 'styles-pack'), or read from a file the person chose. Numbers and fixed words only. A style that states fewer
 * than PACK_MIN_PEOPLE people is refused, as is any pack whose stated privacy bar is lower.
 */
export function parseStylesPack(text: string): StylesPack | null {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return null; }
  if (!isObj(data) || data.format !== STYLES_PACK_FORMAT || data.version !== STYLES_PACK_VERSION) return null;
  if (!Number.isSafeInteger(data.revision) || (data.revision as number) < 1) return null;
  if (typeof data.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.day)) return null;
  const privacy = isObj(data.privacy) ? data.privacy : null;
  if (!privacy || typeof privacy.minPeople !== 'number' || privacy.minPeople < PACK_MIN_PEOPLE) return null;
  if (!Array.isArray(data.styles) || data.styles.length > 200) return null;
  const styles: Style[] = [];
  for (const item of data.styles) {
    if (!isObj(item) || typeof item.id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(item.id)) continue;
    const people = typeof item.people === 'number' && Number.isFinite(item.people) ? Math.floor(item.people) : 0;
    const photos = typeof item.photos === 'number' && Number.isFinite(item.photos) ? Math.floor(item.photos) : 0;
    if (people < PACK_MIN_PEOPLE) continue;
    const style = readStyle({ ...item, id: `community:${item.id}` }, 'community');
    if (!style || !style.genres.length) continue;
    styles.push({ ...style, people, photos });
  }
  return { revision: data.revision as number, day: data.day, styles };
}
