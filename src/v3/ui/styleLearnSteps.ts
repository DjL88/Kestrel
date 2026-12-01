/**
 * The device work for "Learn my style from my library" (styleLearn.ts runs the loop): read a few EXIF facts, develop
 * the RAW neutrally with the app's own decoder (the half-size develop the editor uses), decode the finished JPEG
 * small, align and sample them (src/core/styleAlign.ts), and ask Auto what it would have suggested for the neutral
 * develop (so the personal style can learn "how much of Auto's change you keep"). Originals are only read.
 */
import exifr from 'exifr';
import { developRaw16HalfInBrowser } from '../../providers/rawWasm';
import { parseRgb16, rgb16ToRgba, shrinkRgb16 } from '../../core/master16';
import { pairSamples, type Rgba8 } from '../../core/styleAlign';
import { naturalAuto } from '../../core/naturalAuto';
import type { StylePairSamples } from '../../core/styleCalibration';
import type { PhotoEdit } from '../../core/photoEdits';
import { decodeSmall } from '../engine/decode';
import { pairId, type CaptureFacts, type FoundPair, type LibraryFile, type PairOutcome } from './styleLearn';

/** Long edges used: the develop is shrunk to this before the crop search, the final to the next. */
const DEVELOP_EDGE = 1024;
const FINAL_EDGE = 768;

/** Editors named in Software, as fixed keys (the desktop tool's list, camera_profile/pairs.rs). */
const EDITORS: [string, string][] = [
  ['lightroom', 'lightroom'], ['photoshop', 'photoshop'], ['camera raw', 'adobe-camera-raw'], ['capture one', 'capture-one'],
  ['dxo', 'dxo'], ['luminar', 'luminar'], ['affinity', 'affinity'], ['darktable', 'darktable'], ['rawtherapee', 'rawtherapee'],
  ['gimp', 'gimp'], ['on1', 'on1'], ['acdsee', 'acdsee'], ['pixelmator', 'pixelmator'], ['snapseed', 'snapseed'],
  ['nx studio', 'nx-studio'], ['capture nx', 'capture-nx'], ['digital photo professional', 'canon-dpp'],
  ['imaging edge', 'sony-imaging-edge'], ['silkypix', 'silkypix'], ['photos', 'photos-app'], ['picasa', 'picasa'],
  ['inflight', 'inflight'], ['kestrel', 'inflight'],
];

const isFirmware = (software: string) => {
  const s = software.trim().toLowerCase();
  if (/^(ver|firmware|fw)/.test(s)) return true;
  const body = s.replace(/^v+/, '');
  return body.length > 0 && /^[0-9.]+$/.test(body) && /[0-9]/.test(body);
};

/** Which software made a finished JPEG; null for the camera's own JPEG (not the person's edit). */
export function editorOf(software: string | undefined, hasMakerNote: boolean): string | null {
  if (software) {
    const s = software.toLowerCase();
    const hit = EDITORS.find(([needle]) => s.includes(needle));
    if (hit) return hit[1];
    if (isFirmware(software) && hasMakerNote) return null;
    return 'other';
  }
  return hasMakerNote ? null : 'other';
}

interface Facts extends CaptureFacts { make?: string; iso?: number; software?: string; hasMakerNote: boolean }

async function readFacts(file: Blob): Promise<Facts> {
  try {
    const head = await file.slice(0, 1 << 20).arrayBuffer();
    const tags = await exifr.parse(head, { mergeOutput: true, makerNote: true, xmp: false, gps: false, interop: false, ifd1: false }) as Record<string, unknown> | undefined;
    if (!tags) return { hasMakerNote: false };
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const time = tags.DateTimeOriginal instanceof Date ? tags.DateTimeOriginal.toISOString() : text(tags.DateTimeOriginal);
    const sub = tags.SubSecTimeOriginal;
    return {
      make: text(tags.Make), model: text(tags.Model), software: text(tags.Software), time,
      subSec: typeof sub === 'string' || typeof sub === 'number' ? String(sub).trim() : undefined,
      iso: typeof tags.ISO === 'number' && Number.isFinite(tags.ISO) && tags.ISO > 0 ? tags.ISO : undefined,
      hasMakerNote: tags.makerNote != null || tags.MakerNote != null,
    };
  } catch { return { hasMakerNote: false }; }
}

/** Capture facts for files no base name could pair, for pairing across folders by capture time. */
export async function captureFactsFor(files: readonly LibraryFile[]): Promise<Map<string, CaptureFacts>> {
  const out = new Map<string, CaptureFacts>();
  for (const f of files) out.set(f.path, await readFacts(f.file));
  return out;
}

/** Auto's own global suggestion for a neutral picture, or null when it would suggest nothing. */
export function autoFor(picture: Rgba8, iso: number | null): Partial<PhotoEdit> | null {
  try {
    const result = naturalAuto({ pixels: new Uint8ClampedArray(picture.data), width: picture.width, height: picture.height, iso });
    return result.abstained ? null : result.edit;
  } catch { return null; }
}

/** One pair's device work. */
export async function pairStep(pair: FoundPair): Promise<PairOutcome> {
  const finalFacts = await readFacts(pair.final.file);
  const editor = editorOf(finalFacts.software, finalFacts.hasMakerNote);
  if (!editor) return { reason: 'camera-original' };
  const rawFacts = await readFacts(pair.raw.file);
  let develop: Rgba8;
  try {
    const half = await developRaw16HalfInBrowser(pair.raw.file);
    const small = shrinkRgb16(parseRgb16(half.picture, true), DEVELOP_EDGE);
    develop = { width: small.width, height: small.height, data: rgb16ToRgba(small) };
  } catch { return { reason: 'unreadable' }; }
  let final: Rgba8;
  try { final = (await decodeSmall(pair.final.file, FINAL_EDGE)).pixels; } catch { return { reason: 'unreadable' }; }
  const iso = rawFacts.iso ?? finalFacts.iso ?? null;
  const samples: StylePairSamples = pairSamples(develop, final, {
    id: pairId(pair.raw.path, pair.final.path, pair.raw.file.size),
    camera: { make: rawFacts.make ?? finalFacts.make ?? '', model: rawFacts.model ?? finalFacts.model ?? '' },
    iso, editor, pairedBy: pair.by,
  });
  return { samples, auto: autoFor(develop, iso) };
}

/** The neutral samples of a desktop-tool pair as a tiny picture, so Auto can be asked about it (an approximation). */
export function gridPicture(samples: StylePairSamples): Rgba8 {
  const [w, h] = samples.grid;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = samples.neutral[i * 3];
    data[i * 4 + 1] = samples.neutral[i * 3 + 1];
    data[i * 4 + 2] = samples.neutral[i * 3 + 2];
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}
