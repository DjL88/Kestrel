/**
 * InFlight V3 "Places": camera ratings count as "Your choice" (owner decision, wireframe comments 30 Nov 2026).
 *
 * Stars set in the camera (or by another app) are written into the file's XMP packet (`xmp:Rating`); Nikon Z bodies
 * write one inside the NEF. They are READ on import, never written back, and count with the person's own keeps and
 * stars as "Your choice": first into "Edit my best", but never changing the measured tier. A rating of -1 (a reject
 * flag in some apps) is not a choice and never rejects anything here. A file with no XMP rating is unknown, not zero.
 * An XMP label (`xmp:Label`, a colour name) is read as words only, for showing, and counts as a mark.
 *
 * Pure: no DOM, no file access (the caller passes the first bytes it read). Unit-tested in cameraChoice.test.ts.
 */
import { parseXmpRating } from './importOrder';

/** How far into a file the XMP packet is looked for. NEF and DNG put it in the first IFDs; JPEG in APP1. */
export const XMP_SEARCH_BYTES = 2 * 1024 * 1024;
const MAX_PACKET = 256 * 1024;

export interface CameraMarks {
  /** 1..5 stars written in the file, or null (none, zero, a reject flag, or unreadable: unknown). */
  rating: number | null;
  /** The label written in the file (for example "Red"), or null. */
  label: string | null;
  /** Where it came from: the file's XMP, or nothing found. */
  source: 'xmp' | null;
}

const NONE: CameraMarks = { rating: null, label: null, source: null };

/** Find `needle` (ASCII) in bytes, from `from`. */
function indexOf(bytes: Uint8Array, needle: string, from = 0, end = bytes.length): number {
  const first = needle.charCodeAt(0);
  outer: for (let i = from; i <= end - needle.length; i += 1) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < needle.length; j += 1) if (bytes[i + j] !== needle.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

/** The XMP packet text in the first bytes of a file, or null. */
export function xmpPacket(bytes: Uint8Array): string | null {
  const end = Math.min(bytes.length, XMP_SEARCH_BYTES);
  const start = indexOf(bytes, '<x:xmpmeta', 0, end);
  if (start < 0) return null;
  const close = indexOf(bytes, '</x:xmpmeta>', start, Math.min(end, start + MAX_PACKET));
  if (close < 0) return null;
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start, close + '</x:xmpmeta>'.length));
  } catch {
    return null;
  }
}

/** The marks an XMP packet records. */
export function marksFromXmp(xmp: string): CameraMarks {
  const rating = parseXmpRating(xmp) ?? null;
  const labelMatch = /xmp:Label\s*=\s*["']([^"'<>]{1,40})["']/i.exec(xmp) ?? /<xmp:Label>\s*([^<>]{1,40}?)\s*<\/xmp:Label>/i.exec(xmp);
  const label = labelMatch ? labelMatch[1].trim() || null : null;
  return rating === null && label === null ? { ...NONE } : { rating, label, source: 'xmp' };
}

/** The marks in a file's first bytes. Unknown stays unknown. */
export function readCameraMarks(bytes: Uint8Array | null | undefined): CameraMarks {
  if (!bytes || !bytes.length) return { ...NONE };
  const xmp = xmpPacket(bytes);
  return xmp ? marksFromXmp(xmp) : { ...NONE };
}

/**
 * Is this photo "Your choice"? The person's keep or stars, or a rating or label from the camera. Never when the person
 * set it aside: their decision in InFlight wins over the camera's.
 */
export function isYourChoice(photo: { decision?: 'keep' | 'reject' | null; rating?: number; camera?: CameraMarks | null }): boolean {
  if (photo.decision === 'reject') return false;
  if (photo.decision === 'keep') return true;
  if (typeof photo.rating === 'number' && photo.rating >= 1) return true;
  return !!photo.camera && ((photo.camera.rating ?? 0) >= 1 || !!photo.camera.label);
}

/** The ordering weight for "Edit my best": the person's stars, then the camera's, then a keep or a label. */
export function choiceWeight(photo: { decision?: 'keep' | 'reject' | null; rating?: number; camera?: CameraMarks | null }): number {
  if (!isYourChoice(photo)) return 0;
  const own = typeof photo.rating === 'number' ? Math.max(0, Math.min(5, Math.round(photo.rating))) : 0;
  const camera = photo.camera?.rating ?? 0;
  return Math.max(own, camera) * 2 + (photo.decision === 'keep' || photo.camera?.label ? 1 : 0) + 1;
}

/** British English drafts, for the integrator to add to src/i18n/areas/v3 (choose.ts). */
export const CAMERA_CHOICE_WORDS_EN: Readonly<Record<string, string>> = {
  chipYourChoice: 'Your choice',
  yourChoiceCamera: 'your choice · ★{stars} in camera',
  yourChoiceLabel: 'your choice · {label} label in the file',
  yourChoiceNote: 'Stars and labels from the camera are read, never written back to your files.',
};
