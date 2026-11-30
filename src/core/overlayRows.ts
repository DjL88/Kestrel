/**
 * InFlight V3 "Places": Share's Overlay tab as V2-style rows (owner decision, wireframe comments 30 Nov 2026).
 *
 * Each row is text built from {fields}, for example "{Camera} · {Lens}" or "{Shutter} · {Aperture} · {ISO}", with a
 * style, a show/hide switch, drag to reorder, remove, "+ Add row", and saved presets. The rows block snaps as one to a
 * 9-point grid.
 *
 * Every field comes from the photo's own metadata. Camera and lens names are tidied with the same rules the rest of
 * the app uses (src/core/autoCorrectNames.ts). A field the photo does not record is DROPPED from the line, together
 * with the separator next to it, and never guessed; a row left with nothing in it is not drawn. Words the person typed
 * are kept as they are.
 *
 * V2 rows (src/v2/ui/contract.ts OverlayTextRow) list field ids instead of text; `textFromV2Fields` turns one into the
 * token text so a V2 overlay can be carried over. Drawing stays V2's (preview = export); this decides only the words.
 *
 * Pure: no DOM. Unit-tested in overlayRows.test.ts.
 */
import { friendlyCamera, friendlyLens, type NameRule } from './autoCorrectNames';

/** The facts a photo records (V3Exif plus the person's title and place), all optional. */
export interface OverlayFacts {
  make?: string;
  model?: string;
  lens?: string;
  /** Seconds. */
  exposureTime?: number;
  fNumber?: number;
  iso?: number;
  /** Millimetres. */
  focalLength?: number;
  /** Capture time, ms since epoch. */
  takenAt?: number;
  title?: string;
  place?: string;
  filename?: string;
  /** 1..5 stars. */
  rating?: number;
}

export type OverlayFieldName = 'Title' | 'Camera' | 'Lens' | 'Shutter' | 'Aperture' | 'ISO' | 'Focal' | 'Place' | 'Date' | 'Time' | 'Filename' | 'Rating';

/** The fields the "+ Field" picker offers, in this order. */
export const OVERLAY_FIELD_NAMES: readonly OverlayFieldName[] = ['Title', 'Camera', 'Lens', 'Shutter', 'Aperture', 'ISO', 'Focal', 'Place', 'Date', 'Time', 'Filename', 'Rating'];

/** Other spellings a typed token may use. Matched without regard to case or spaces. */
const ALIASES: Readonly<Record<string, OverlayFieldName>> = {
  title: 'Title', camera: 'Camera', body: 'Camera', lens: 'Lens', shutter: 'Shutter', shutterspeed: 'Shutter', exposure: 'Shutter',
  aperture: 'Aperture', fnumber: 'Aperture', iso: 'ISO', focal: 'Focal', focallength: 'Focal', place: 'Place', location: 'Place',
  date: 'Date', time: 'Time', filename: 'Filename', file: 'Filename', rating: 'Rating', stars: 'Rating',
};

export function fieldNamed(token: string): OverlayFieldName | null {
  return ALIASES[token.replace(/\s+/g, '').toLowerCase()] ?? null;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const text = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  const t = v.replace(/\s+/g, ' ').trim();
  return /^(?:not recorded|unknown|n\/a|—|-)$/i.test(t) ? '' : t;
};
const trim1 = (v: number) => String(Number(v.toFixed(1)));

/** "1/2000 s", "1/4 s", "0.5 s", "2 s", "30 s". Empty when not recorded. */
export function shutterText(seconds: number | undefined): string {
  if (!finite(seconds) || seconds <= 0) return '';
  if (seconds >= 1) return `${trim1(seconds)} s`;
  if (seconds >= 0.3) return `${trim1(seconds)} s`;
  return `1/${Math.round(1 / seconds)} s`;
}

export function apertureText(f: number | undefined): string {
  return finite(f) && f > 0 ? `f/${trim1(f)}` : '';
}

/** Options for the words: the date's language and the camera/lens name rules (the person's Auto-correct names). */
export interface OverlayWordOptions {
  locale?: string;
  /** IANA time zone the date and time are shown in. Default: the device's. */
  timeZone?: string;
  rules?: readonly NameRule[];
  /** Camera and lens exactly as the camera wrote them, instead of the tidied names. */
  rawNames?: boolean;
}

/** One field's words for this photo, or '' when the photo does not record it. */
export function fieldText(field: OverlayFieldName, facts: OverlayFacts, options: OverlayWordOptions = {}): string {
  switch (field) {
    case 'Title': return text(facts.title);
    case 'Place': return text(facts.place);
    case 'Filename': return text(facts.filename);
    case 'Camera': {
      const make = text(facts.make), model = text(facts.model);
      const raw = model && make && model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0]) ? model : [make, model].filter(Boolean).join(' ');
      if (!raw) return '';
      return options.rawNames ? raw : text(friendlyCamera(raw, options.rules)) || raw;
    }
    case 'Lens': {
      const raw = text(facts.lens);
      if (!raw) return '';
      return options.rawNames ? raw : text(friendlyLens(raw, options.rules)) || raw;
    }
    case 'Shutter': return shutterText(facts.exposureTime);
    case 'Aperture': return apertureText(facts.fNumber);
    case 'ISO': return finite(facts.iso) && facts.iso > 0 ? `ISO ${Math.round(facts.iso)}` : '';
    case 'Focal': return finite(facts.focalLength) && facts.focalLength > 0 ? `${Math.round(facts.focalLength)} mm` : '';
    case 'Rating': return finite(facts.rating) && facts.rating >= 1 ? '★'.repeat(Math.min(5, Math.round(facts.rating))) : '';
    case 'Date':
    case 'Time': {
      if (!finite(facts.takenAt)) return '';
      const when = new Date(facts.takenAt);
      if (Number.isNaN(when.getTime())) return '';
      const zone = options.timeZone ? { timeZone: options.timeZone } : {};
      try {
        return field === 'Date'
          ? when.toLocaleDateString(options.locale ?? 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', ...zone })
          : when.toLocaleTimeString(options.locale ?? 'en-GB', { hour: '2-digit', minute: '2-digit', ...zone });
      } catch {
        return '';
      }
    }
    default: return '';
  }
}

type Piece = { kind: 'text'; value: string } | { kind: 'field'; field: OverlayFieldName | null; raw: string };

/** Split row text into typed words and {fields}. An unknown {token} stays as the person typed it. */
export function parseRowText(template: string): Piece[] {
  const pieces: Piece[] = [];
  const re = /\{([^{}]{1,40})\}/g;
  let last = 0;
  for (let m = re.exec(template); m; m = re.exec(template)) {
    if (m.index > last) pieces.push({ kind: 'text', value: template.slice(last, m.index) });
    const field = fieldNamed(m[1]);
    pieces.push(field ? { kind: 'field', field, raw: m[0] } : { kind: 'text', value: m[0] });
    last = m.index + m[0].length;
  }
  if (last < template.length) pieces.push({ kind: 'text', value: template.slice(last) });
  return pieces;
}

/** Words made only of separators and spaces ("·", "|", ",", "–", "/"). */
const isSeparator = (value: string) => /^[\s·•|,;/–—-]*$/.test(value);

/** The row's words for one photo: missing fields dropped with their separator, never guessed. '' when nothing is left. */
export function rowText(template: string, facts: OverlayFacts, options: OverlayWordOptions = {}): string {
  const pieces = parseRowText(template).map((p) => (p.kind === 'field' ? { ...p, value: fieldText(p.field!, facts, options) } : p));
  const out: { value: string; field: boolean; missing: boolean }[] = pieces.map((p) => ({ value: p.value, field: p.kind === 'field', missing: p.kind === 'field' && !p.value }));
  for (let i = 0; i < out.length; i += 1) {
    if (!out[i].missing) continue;
    // Drop the separator before it (or, at the start, the one after it), so "A · {missing} · B" reads "A · B".
    const before = i - 1, after = i + 1;
    const hasFieldBefore = out.slice(0, i).some((p) => p.field && !p.missing && p.value);
    if (before >= 0 && !out[before].field && isSeparator(out[before].value) && hasFieldBefore) out[before].value = '';
    else if (after < out.length && !out[after].field && isSeparator(out[after].value)) out[after].value = '';
  }
  let line = out.map((p) => p.value).join('');
  // Separators left dangling at either end go too.
  line = line.replace(/^[\s·•|,;/–—-]+/, '').replace(/[\s·•|,;/–—-]+$/, '').replace(/\s{2,}/g, ' ');
  return line.trim();
}

// ------------------------------------------------------------------ the rows block

export type OverlayRowStyle = 'title' | 'normal' | 'small';
/** V2's bundled fonts (SIL Open Font Licence, src/v2/ui/stub.ts INITIAL_FONTS): the same offline and in every file. */
export const OVERLAY_FONTS = ['jakarta', 'inter', 'dm-sans', 'outfit', 'oswald', 'playfair', 'lora', 'fraunces', 'cormorant', 'jetbrains', 'caveat'] as const;
export type OverlayFontId = (typeof OVERLAY_FONTS)[number];
/** Each bundled font's name and CSS family (as V2's INITIAL_FONTS). Only these can be chosen: no arbitrary CSS. */
export const OVERLAY_FONT_FACES: Readonly<Record<OverlayFontId, { label: string; css: string; family: string }>> = {
  jakarta: { label: 'Plus Jakarta Sans', family: 'Plus Jakarta Sans', css: '"Plus Jakarta Sans", system-ui, sans-serif' },
  inter: { label: 'Inter', family: 'Inter', css: 'Inter, system-ui, sans-serif' },
  'dm-sans': { label: 'DM Sans', family: 'DM Sans', css: '"DM Sans", system-ui, sans-serif' },
  outfit: { label: 'Outfit', family: 'Outfit', css: 'Outfit, system-ui, sans-serif' },
  oswald: { label: 'Oswald', family: 'Oswald', css: 'Oswald, "Arial Narrow", sans-serif' },
  playfair: { label: 'Playfair Display', family: 'Playfair Display', css: '"Playfair Display", Georgia, serif' },
  lora: { label: 'Lora', family: 'Lora', css: 'Lora, Georgia, serif' },
  fraunces: { label: 'Fraunces', family: 'Fraunces', css: 'Fraunces, Georgia, serif' },
  cormorant: { label: 'Cormorant Garamond', family: 'Cormorant Garamond', css: '"Cormorant Garamond", Georgia, serif' },
  jetbrains: { label: 'JetBrains Mono', family: 'JetBrains Mono', css: '"JetBrains Mono", ui-monospace, monospace' },
  caveat: { label: 'Caveat', family: 'Caveat', css: 'Caveat, cursive' },
};
export const OVERLAY_WEIGHTS = [400, 500, 600, 700] as const;
export type OverlayWeight = (typeof OVERLAY_WEIGHTS)[number];

export interface OverlayRow {
  id: string;
  text: string;
  style: OverlayRowStyle;
  shown: boolean;
  /** V2's per-row look. Missing values follow the style (title: Plus Jakarta Sans 700 at 5%; small: Inter 500 at 2.6%). */
  font?: OverlayFontId;
  /** Text height as a share of the shape's shorter side, 0.012..0.12. */
  size?: number;
  weight?: OverlayWeight;
  /** #rrggbb; missing = white (or dark on a light border band). */
  colour?: string;
  upper?: boolean;
}

export type NinePoint = 'top-left' | 'top' | 'top-right' | 'left' | 'centre' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';
export const NINE_POINTS: readonly NinePoint[] = ['top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right'];

/** A box behind the text (V2's "text background"): colour, opacity, padding and corner radius as shares of the text size. */
export interface OverlayBox { on: boolean; colour: string; opacity: number; padding: number; radius: number }
export const DEFAULT_BOX: OverlayBox = { on: false, colour: '#000000', opacity: 0.55, padding: 0.6, radius: 0.3 };

export type OverlayAlign = 'left' | 'centre' | 'right';

export interface OverlayRowsBlock {
  rows: OverlayRow[];
  at: NinePoint;
  /** Off by default: nothing is written on a photo until the person turns the text on (owner, 30 Nov 2026). */
  on?: boolean;
  /** Dragged off the nine points: the block's centre as fractions of the photo. Null = snapped to `at`. */
  free?: { x: number; y: number } | null;
  /** How the rows line up inside the block; missing = by the side it sits on. */
  align?: OverlayAlign;
  box?: OverlayBox;
}

export const MAX_ROWS = 12;
export const MAX_ROW_TEXT = 200;

/** The wireframe's starting rows, off until the person turns the text on. */
export const DEFAULT_ROWS_BLOCK: OverlayRowsBlock = {
  at: 'bottom-left',
  on: false,
  rows: [
    { id: 'row-1', text: '{Title}', style: 'title', shown: true },
    { id: 'row-2', text: '{Camera} · {Lens}', style: 'small', shown: true },
    { id: 'row-3', text: '{Shutter} · {Aperture} · {ISO}', style: 'small', shown: true },
    { id: 'row-4', text: '{Place} · {Date}', style: 'small', shown: false },
  ],
};

const STYLES: readonly OverlayRowStyle[] = ['title', 'normal', 'small'];
export const STYLE_SIZE: Readonly<Record<OverlayRowStyle, number>> = { title: 0.05, normal: 0.032, small: 0.026 };
export const HEX = /^#[0-9a-f]{6}$/i;
const clampTo = (v: unknown, lo: number, hi: number, fallback: number) => (finite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** A row's look with every value filled in. */
export function rowLook(row: OverlayRow): { font: OverlayFontId; size: number; weight: OverlayWeight; colour: string | null; upper: boolean } {
  return {
    font: row.font ?? (row.style === 'title' ? 'jakarta' : 'inter'),
    size: row.size ?? STYLE_SIZE[row.style],
    weight: row.weight ?? (row.style === 'title' ? 700 : 500),
    colour: row.colour ?? null,
    upper: !!row.upper,
  };
}

export function cleanBox(value: unknown): OverlayBox {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<OverlayBox>;
  return {
    on: v.on === true,
    colour: typeof v.colour === 'string' && HEX.test(v.colour) ? v.colour.toLowerCase() : DEFAULT_BOX.colour,
    opacity: clampTo(v.opacity, 0, 1, DEFAULT_BOX.opacity),
    padding: clampTo(v.padding, 0, 2, DEFAULT_BOX.padding),
    radius: clampTo(v.radius, 0, 1, DEFAULT_BOX.radius),
  };
}

/** A block read back safely: unknown values replaced, at most 12 rows, ids unique. */
export function readRowsBlock(value: unknown): OverlayRowsBlock {
  if (!value || typeof value !== 'object') return structuredCopy(DEFAULT_ROWS_BLOCK);
  const v = value as Record<string, unknown>;
  const at = NINE_POINTS.includes(v.at as NinePoint) ? (v.at as NinePoint) : DEFAULT_ROWS_BLOCK.at;
  const seen = new Set<string>();
  const rows = (Array.isArray(v.rows) ? v.rows : []).flatMap((raw): OverlayRow[] => {
    if (!raw || typeof raw !== 'object') return [];
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id) || typeof r.text !== 'string') return [];
    seen.add(r.id);
    const row: OverlayRow = { id: r.id, text: r.text.slice(0, MAX_ROW_TEXT), style: STYLES.includes(r.style as OverlayRowStyle) ? (r.style as OverlayRowStyle) : 'normal', shown: r.shown !== false };
    if (OVERLAY_FONTS.includes(r.font as OverlayFontId)) row.font = r.font as OverlayFontId;
    if (finite(r.size)) row.size = Math.min(0.12, Math.max(0.012, r.size));
    if (OVERLAY_WEIGHTS.includes(r.weight as OverlayWeight)) row.weight = r.weight as OverlayWeight;
    if (typeof r.colour === 'string' && HEX.test(r.colour)) row.colour = r.colour.toLowerCase();
    if (r.upper === true) row.upper = true;
    return [row];
  }).slice(0, MAX_ROWS);
  // A block saved before the on switch existed was drawn, so it stays on.
  const block: OverlayRowsBlock = { at, rows, on: v.on !== false };
  const free = v.free as { x?: unknown; y?: unknown } | null | undefined;
  if (free && finite(free.x) && finite(free.y)) block.free = { x: Math.min(1, Math.max(0, free.x)), y: Math.min(1, Math.max(0, free.y)) };
  if (v.align === 'left' || v.align === 'centre' || v.align === 'right') block.align = v.align;
  if (v.box) block.box = cleanBox(v.box);
  return block;
}

const structuredCopy = (block: OverlayRowsBlock): OverlayRowsBlock => ({
  ...block, rows: block.rows.map((r) => ({ ...r })), ...(block.free ? { free: { ...block.free } } : {}), ...(block.box ? { box: { ...block.box } } : {}),
});

export function addRow(block: OverlayRowsBlock, text = '{Title}', style: OverlayRowStyle = 'normal'): OverlayRowsBlock {
  if (block.rows.length >= MAX_ROWS) return structuredCopy(block);
  const used = new Set(block.rows.map((r) => r.id));
  let n = block.rows.length + 1;
  while (used.has(`row-${n}`)) n += 1;
  return { ...structuredCopy(block), rows: [...block.rows.map((r) => ({ ...r })), { id: `row-${n}`, text: text.slice(0, MAX_ROW_TEXT), style, shown: true }] };
}

export const removeRow = (block: OverlayRowsBlock, id: string): OverlayRowsBlock => ({ ...structuredCopy(block), rows: block.rows.filter((r) => r.id !== id).map((r) => ({ ...r })) });

export function updateRow(block: OverlayRowsBlock, id: string, patch: Partial<Omit<OverlayRow, 'id'>>): OverlayRowsBlock {
  return readRowsBlock({ ...block, rows: block.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
}

/** Drag to reorder (or Alt+arrow): the row at `from` moves to `to`. */
export function moveRow(block: OverlayRowsBlock, from: number, to: number): OverlayRowsBlock {
  const rows = block.rows.map((r) => ({ ...r }));
  if (!Number.isInteger(from) || from < 0 || from >= rows.length) return { ...structuredCopy(block), rows };
  const target = Math.max(0, Math.min(rows.length - 1, Number.isInteger(to) ? to : from));
  const [row] = rows.splice(from, 1);
  rows.splice(target, 0, row);
  return { ...structuredCopy(block), rows };
}

/** Insert a field at the end of a row's text, joined with " · " when the row already has words. */
export function appendField(rowTextValue: string, field: OverlayFieldName): string {
  const trimmed = rowTextValue.trim();
  return (trimmed ? `${trimmed} · {${field}}` : `{${field}}`).slice(0, MAX_ROW_TEXT);
}

/** Where each of the nine points puts a block's centre, as fractions of the photo, with `margin` from the edges. */
export function ninePointCentre(at: NinePoint, half: { w: number; h: number }, margin: number): { x: number; y: number } {
  const col = at.endsWith('left') || at === 'left' ? 0 : at.endsWith('right') || at === 'right' ? 2 : 1;
  const row = at.startsWith('top') ? 0 : at.startsWith('bottom') ? 2 : 1;
  const x = col === 0 ? margin + half.w : col === 2 ? 1 - margin - half.w : 0.5;
  const y = row === 0 ? margin + half.h : row === 2 ? 1 - margin - half.h : 0.5;
  return { x, y };
}

/**
 * A drop of a block (its centre at x, y, fractions of the photo): snapped to the nearest of the nine points when it lands
 * within `snap` of one, else placed freely there. `half` is the block's half size, for where each point would put it.
 */
export function placeDrop(x: number, y: number, half: { w: number; h: number }, margin: number, snap = 0.06): { at: NinePoint; free: { x: number; y: number } | null } {
  const cx = finite(x) ? Math.min(1, Math.max(0, x)) : 0.5, cy = finite(y) ? Math.min(1, Math.max(0, y)) : 0.5;
  let best: NinePoint = 'centre', bestD = Infinity;
  for (const at of NINE_POINTS) {
    const c = ninePointCentre(at, half, margin);
    const d = Math.hypot(c.x - cx, c.y - cy);
    if (d < bestD) { bestD = d; best = at; }
  }
  if (bestD <= snap) return { at: best, free: null };
  return { at: best, free: { x: Math.round(cx * 1e4) / 1e4, y: Math.round(cy * 1e4) / 1e4 } };
}

/** The nearest of the nine points to a drop position (fractions of the shape). */
export function snapToNine(x: number, y: number): NinePoint {
  const col = !finite(x) ? 0 : x < 1 / 3 ? 0 : x < 2 / 3 ? 1 : 2;
  const row = !finite(y) ? 2 : y < 1 / 3 ? 0 : y < 2 / 3 ? 1 : 2;
  return NINE_POINTS[row * 3 + col];
}

/** The lines to draw for one photo: shown rows with words left after dropping missing fields. */
export function drawnRows(block: OverlayRowsBlock, facts: OverlayFacts, options: OverlayWordOptions = {}): { id: string; text: string; style: OverlayRowStyle; row: OverlayRow }[] {
  if (block.on === false) return [];
  return block.rows.filter((r) => r.shown).map((r) => ({ id: r.id, text: rowText(r.text, facts, options), style: r.style, row: r })).filter((r) => r.text);
}

/** A saved preset: a name and the rows block. */
export interface OverlayPreset { id: string; name: string; block: OverlayRowsBlock }

export function savePreset(presets: readonly OverlayPreset[], name: string, block: OverlayRowsBlock): OverlayPreset[] {
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 60) || 'My overlay';
  const existing = presets.find((p) => p.name.toLowerCase() === clean.toLowerCase());
  const preset: OverlayPreset = { id: existing?.id ?? `preset-${presets.length + 1}-${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: clean, block: structuredCopy(block) };
  return existing ? presets.map((p) => (p === existing ? preset : p)) : [...presets, preset].slice(-50);
}

export const applyPreset = (preset: OverlayPreset): OverlayRowsBlock => ({ ...readRowsBlock(preset.block), on: true });

/** A V2 row's field list as token text (V2 field ids from src/v2/ui/contract.ts OverlayFieldId). */
export function textFromV2Fields(fields: readonly string[], customText = ''): string {
  const map: Readonly<Record<string, string>> = {
    camera: '{Camera}', lens: '{Lens}', aperture: '{Aperture}', shutter: '{Shutter}', iso: '{ISO}', focalLength: '{Focal}',
    capturedAt: '{Date}', title: '{Title}', filename: '{Filename}', rating: '{Rating}',
  };
  return [...new Set(fields)].map((f) => (f === 'custom' ? customText.trim() : map[f] ?? '')).filter(Boolean).join(' · ');
}

/** British English drafts, for the integrator to add to src/i18n/areas/v3 (export.ts / Share). */
export const OVERLAY_ROW_WORDS_EN: Readonly<Record<string, string>> = {
  overlayAddRow: '+ Add row',
  overlayAddField: '+ Field',
  overlayRemoveRow: 'Remove row',
  overlayShowRow: 'Show this row',
  overlayStyleTitle: 'Title',
  overlayStyleNormal: 'Normal',
  overlayStyleSmall: 'Small',
  overlaySavePreset: 'Save as preset',
  overlayApplyPreset: 'Use preset',
  overlayMissingField: 'Fields this photo does not record are left out, never guessed.',
  overlayFieldTitle: 'Title', overlayFieldCamera: 'Camera', overlayFieldLens: 'Lens', overlayFieldShutter: 'Shutter',
  overlayFieldAperture: 'Aperture', overlayFieldISO: 'ISO', overlayFieldFocal: 'Focal length', overlayFieldPlace: 'Place',
  overlayFieldDate: 'Date', overlayFieldTime: 'Time', overlayFieldFilename: 'File name', overlayFieldRating: 'Stars',
};
