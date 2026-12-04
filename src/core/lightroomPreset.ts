/**
 * Read a Lightroom Classic / Camera Raw develop preset (.xmp) and map only the sliders Kestrel genuinely has.
 *
 * The slider mapping is the documented first-order one in `lrcatStyleMap.ts` (LR_RULES): same direction, similar size
 * on a typical photo, never claimed to be Lightroom's maths. Every other setting the preset holds (curves, HSL, colour
 * grading, local masks, lens profiles, sharpening, noise reduction, texture, clarity, dehaze, absolute white balance,
 * effects, crop and so on) is listed by name in `unmapped`, so the person is told exactly what was not applied.
 * Nothing is dropped silently. Pure: no file access; the caller reads the text.
 */
import { LR_RULES } from './lrcatStyleMap';
import type { PhotoEdit } from './photoEdits';

export interface LightroomPresetResult {
  /** The preset's own name, when it has one. */
  name: string | null;
  /** Kestrel sliders set by the preset (only keys it mapped). */
  values: Partial<PhotoEdit>;
  /** Lightroom setting names that were applied. */
  mapped: string[];
  /** Lightroom setting names present in the file that Kestrel did not apply, in file order. */
  unmapped: string[];
}

export type LightroomPresetError = 'not-preset' | 'too-large' | 'old-process';

/** Descriptive fields of the preset itself, not develop settings: neither applied nor reported. */
const ABOUT = new Set([
  'Version', 'ProcessVersion', 'PresetType', 'UUID', 'Name', 'ShortName', 'SortName', 'Group', 'Description', 'Cluster',
  'Copyright', 'ContactInfo', 'HasSettings', 'SupportsAmount', 'SupportsAmount2', 'SupportsColor', 'SupportsMonochrome',
  'SupportsHighDynamicRange', 'SupportsNormalDynamicRange', 'SupportsSceneReferred', 'SupportsOutputReferred',
  'RequiresRGBTables', 'CameraModelRestrictive', 'CameraProfile', 'CameraProfileDigest',
]);

const LIMIT: Record<string, readonly [number, number]> = { exposure: [-12.5, 12.5] };
const MAX_BYTES = 2_000_000;

const number = (text: string): number | null => {
  const v = Number(text.trim());
  return text.trim() !== '' && Number.isFinite(v) ? v : null;
};

const decode = (text: string) => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Every crs: setting in file order: attributes (crs:Key="v") and elements (<crs:Key>v</crs:Key> or structured). */
function readSettings(xml: string): Map<string, string> {
  const found: { at: number; key: string; value: string }[] = [];
  for (const m of xml.matchAll(/\bcrs:([A-Za-z0-9_]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    found.push({ at: m.index ?? 0, key: m[1], value: decode(m[3] ?? m[4] ?? '') });
  }
  for (const m of xml.matchAll(/<crs:([A-Za-z0-9_]+)(\s[^>]*)?>([\s\S]*?)<\/crs:\1>/g)) {
    const inner = m[3];
    found.push({ at: m.index ?? 0, key: m[1], value: inner.includes('<') ? decode(inner.match(/<rdf:li[^>]*>([^<]*)<\/rdf:li>/)?.[1] ?? '[structured]') : decode(inner) });
  }
  // Self-closing structured elements such as <crs:MaskGroupBasedCorrections/> still count as present.
  for (const m of xml.matchAll(/<crs:([A-Za-z0-9_]+)[^>]*\/>/g)) found.push({ at: m.index ?? 0, key: m[1], value: '[structured]' });
  found.sort((a, b) => a.at - b.at);
  const settings = new Map<string, string>();
  for (const { key, value } of found) if (!settings.has(key)) settings.set(key, value.trim());
  return settings;
}

export function readLightroomPreset(text: string): LightroomPresetResult | { error: LightroomPresetError } {
  if (text.length > MAX_BYTES) return { error: 'too-large' };
  if (!/xmlns:crs\s*=|\bcrs:/.test(text)) return { error: 'not-preset' };
  const settings = readSettings(text);
  if (!settings.size) return { error: 'not-preset' };
  const version = number(settings.get('ProcessVersion') ?? '');
  // Before Process Version 2012 (6.7) the basic sliders have different names and maths: say so, do not guess.
  if (version !== null && version < 6.7) return { error: 'old-process' };

  const values: Record<string, number> = {};
  const used = new Set<string>();
  for (const rule of LR_RULES) {
    const raw = settings.get(rule.from);
    if (raw === undefined) continue;
    const v = number(raw);
    if (v === null) continue;
    const [lo, hi] = LIMIT[rule.key] ?? [-2, 2];
    values[rule.key] = Math.round(Math.min(hi, Math.max(lo, v * rule.factor)) * 100) / 100;
    used.add(rule.from);
  }
  // As Shot white balance is Kestrel's neutral warmth and tint. A custom one is absolute kelvin: not mapped.
  if (settings.get('WhiteBalance') === 'As Shot') {
    values.warmth = 0;
    values.tint = 0;
    used.add('WhiteBalance');
  }
  // Kestrel renders Colour -2 as true greyscale (presets.ts), the same intent as Lightroom's Black & White.
  const grey = settings.get('ConvertToGrayscale');
  if (grey === 'True' || grey === 'true') {
    values.colour = -2;
    used.add('ConvertToGrayscale');
  } else if (grey === 'False' || grey === 'false') used.add('ConvertToGrayscale');

  const mapped: string[] = [];
  const unmapped: string[] = [];
  for (const key of settings.keys()) {
    if (ABOUT.has(key)) continue;
    (used.has(key) ? mapped : unmapped).push(key);
  }
  const name = settings.get('Name')?.trim() || null;
  return { name: name && name !== '[structured]' ? name.slice(0, 60) : null, values: values as Partial<PhotoEdit>, mapped, unmapped };
}
