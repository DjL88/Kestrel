/**
 * InFlight V3: RAW + JPEG pairs are one photo for culling.
 *
 * A camera set to RAW + JPEG writes both files for one shot, with the same name and different extensions. Culling
 * them as two photos put both in the same burst (the JPEG a few places below its RAW) and counted the shot twice in
 * the tiers. The rule is V2's (rawJpegPairs.ts), on plain inputs so V3 can use it: a pair only when it is unambiguous,
 * exactly one RAW and one JPEG with the same name in the same folder, and, when both record a capture time, within two
 * seconds of each other. Anything else stays as separate photos rather than being guessed into a pair.
 *
 * The RAW is the photo that is measured, grouped and tiered; its JPEG is the camera's own rendering of the same shot,
 * kept beside it, and one decision covers both (withPartners in rawJpegPairs.ts). No file is changed or hidden.
 */
import { isRawPreviewFile } from './rawFormats';

export interface CaptureFile {
  id: string;
  /** File name, with its extension. */
  name: string;
  /** The folder it came from (any form, compared case-insensitively), or '' / undefined when only the name is known. */
  folder?: string;
  takenAt?: number;
}

/** Most a RAW and its JPEG may differ in recorded capture time. */
export const PAIR_TIME_MS = 2000;

const isJpeg = (name: string) => /\.jpe?g$/i.test(name);
const stem = (name: string) => name.replace(/\.[^.]+$/, '').normalize('NFC').toLowerCase();
const folderKey = (folder: string | undefined) => (folder ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** JPEG id → RAW id for every unambiguous RAW + JPEG pair. Deterministic; each id appears at most once. */
export function pairCaptures(files: readonly CaptureFile[]): Map<string, string> {
  const groups = new Map<string, { raws: CaptureFile[]; jpegs: CaptureFile[] }>();
  const seen = new Set<string>();
  for (const file of files) {
    if (!file || typeof file.name !== 'string' || seen.has(file.id)) continue;
    seen.add(file.id);
    const raw = isRawPreviewFile(file.name);
    if (!raw && !isJpeg(file.name)) continue;
    const key = `${folderKey(file.folder)}\u0000${stem(file.name)}`;
    const group = groups.get(key) ?? { raws: [], jpegs: [] };
    (raw ? group.raws : group.jpegs).push(file);
    groups.set(key, group);
  }
  const rawOf = new Map<string, string>();
  for (const { raws, jpegs } of groups.values()) {
    if (raws.length !== 1 || jpegs.length !== 1) continue;
    const [raw] = raws, [jpeg] = jpegs;
    if (finite(raw.takenAt) && finite(jpeg.takenAt) && Math.abs(raw.takenAt - jpeg.takenAt) > PAIR_TIME_MS) continue;
    rawOf.set(jpeg.id, raw.id);
  }
  return rawOf;
}

/**
 * Both directions of a pair: each file's id -> the other file of its shot (RAW -> JPEG and JPEG -> RAW), from
 * pairCaptures' JPEG -> RAW map.
 */
export function pairPartners(rawOf: ReadonlyMap<string, string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const [jpeg, raw] of rawOf) { out.set(jpeg, raw); out.set(raw, jpeg); }
  return out;
}

/**
 * The file-type badge a photo shows in words (never colour alone): "RAW + JPEG" for the RAW of a pair, "JPEG" for a
 * pair's camera JPEG and any other JPEG, "RAW" for a lone RAW, null for other kinds. Format names, not translated.
 */
export function captureFileLabel(kind: string, paired: boolean): 'RAW' | 'JPEG' | 'RAW + JPEG' | null {
  if (kind === 'raw') return paired ? 'RAW + JPEG' : 'RAW';
  if (kind === 'jpeg') return 'JPEG';
  return null;
}

/** How many shots the files are, counting each RAW + JPEG pair once (its camera JPEG is the one not counted). */
export function shotCount(photos: readonly { kind: string; pairedWith?: string | null }[]): { shots: number; pairs: number } {
  let pairs = 0;
  for (const photo of photos) if (photo.kind !== 'raw' && photo.pairedWith) pairs += 1;
  return { shots: photos.length - pairs, pairs };
}
