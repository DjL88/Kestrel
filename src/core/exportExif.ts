import type { CaptureStamp } from './types';

/**
 * Camera details for an exported JPEG, only when the photographer turns them on (P0.6: "EXIF only when opted in").
 *
 * What goes in is what the original file itself said, never a guess: the camera, the lens, the exposure (shutter,
 * aperture, ISO, focal length) and the capture dates exactly as the camera wrote them (with their time-zone offsets when
 * the file had them). The export time is DateTime. Orientation is always 1, because exported pixels are already upright.
 * Location is never written: Kestrel does not read GPS for V3 photos, and an export must not carry where a photo was
 * taken unless a later, separate choice says so.
 */
export interface ExportCameraDetails {
  /** The camera's name as shown in the app (make and model together, from formatCameraLabel). */
  camera?: string;
  lens?: string;
  /** Seconds. */
  exposureTime?: number;
  fNumber?: number;
  iso?: number;
  /** Millimetres. */
  focalLength?: number;
  capture?: CaptureStamp;
}

type Entry = { tag: number; type: 2 | 3 | 5; count: number; bytes: Uint8Array };

const ASCII = 2, SHORT = 3, RATIONAL = 5;
const text = new TextEncoder();

function ascii(tag: number, value: string | undefined): Entry[] {
  // Printable ASCII only (TIFF ASCII), bounded; anything else is dropped rather than written wrongly.
  const clean = value?.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 120);
  if (!clean) return [];
  const bytes = text.encode(`${clean}\0`);
  return [{ tag, type: ASCII, count: bytes.length, bytes }];
}

function short(tag: number, value: number | undefined): Entry[] {
  if (!(typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 65535)) return [];
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, Math.round(value), true);
  return [{ tag, type: SHORT, count: 1, bytes }];
}

/** A positive number as an unsigned rational: exact for 1/n shutter speeds, otherwise to 1/10000. */
function rational(tag: number, value: number | undefined): Entry[] {
  if (!(typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 1e6)) return [];
  let numerator: number, denominator: number;
  const inverse = 1 / value;
  if (value < 1 && Math.abs(inverse - Math.round(inverse)) < 1e-6) { numerator = 1; denominator = Math.round(inverse); }
  else { denominator = 10000; numerator = Math.round(value * denominator); }
  const bytes = new Uint8Array(8);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, numerator, true);
  view.setUint32(4, denominator, true);
  return [{ tag, type: RATIONAL, count: 1, bytes }];
}

/** A little-endian TIFF block (the body of a JPEG "Exif" APP1) with IFD0 and its Exif IFD. */
export function exportExifTiff(details: ExportCameraDetails, exportedAt: Date): Uint8Array {
  const stamp = details.capture;
  const exportTime = exportedAt.toISOString().slice(0, 19).replace(/-/g, ':').replace('T', ' ');
  const ifd0: Entry[] = [
    ...ascii(0x0110, details.camera), // Model
    ...short(0x0112, 1), // Orientation: the pixels are upright
    ...ascii(0x0131, 'InFlight'), // Software
    ...ascii(0x0132, exportTime), // DateTime: when this file was made (UTC)
  ];
  const exif: Entry[] = [
    ...rational(0x829a, details.exposureTime),
    ...rational(0x829d, details.fNumber),
    ...short(0x8827, details.iso),
    ...ascii(0x9003, stamp?.original),
    ...ascii(0x9004, stamp?.digitized),
    ...ascii(0x9010, '+00:00'), // the offset of DateTime above
    ...ascii(0x9011, stamp?.original ? stamp.offsetOriginal : undefined),
    ...ascii(0x9012, stamp?.digitized ? stamp.offsetDigitized : undefined),
    ...rational(0x920a, details.focalLength),
    ...ascii(0xa434, details.lens), // LensModel
  ].sort((a, b) => a.tag - b.tag);
  const ifd0Count = ifd0.length + 1; // + the Exif IFD pointer
  const ifd0At = 8;
  const exifAt = ifd0At + 2 + ifd0Count * 12 + 4;
  let dataAt = exifAt + 2 + exif.length * 12 + 4;
  const dataSize = [...ifd0, ...exif].reduce((sum, e) => sum + (e.bytes.length > 4 ? e.bytes.length + (e.bytes.length & 1) : 0), 0);
  const out = new Uint8Array(dataAt + dataSize);
  const view = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, ifd0At, true);
  // `pointer` is a LONG whose value is an offset (the Exif IFD); entries are written in tag order, as TIFF requires.
  const writeIfd = (at: number, entries: Entry[], pointer?: { tag: number; value: number }) => {
    const all: (Entry | { tag: number; pointer: number })[] = [...entries, ...(pointer ? [{ tag: pointer.tag, pointer: pointer.value }] : [])]
      .sort((a, b) => a.tag - b.tag);
    view.setUint16(at, all.length, true);
    all.forEach((item, i) => {
      const slot = at + 2 + i * 12;
      view.setUint16(slot, item.tag, true);
      if ('pointer' in item) {
        view.setUint16(slot + 2, 4, true); view.setUint32(slot + 4, 1, true); view.setUint32(slot + 8, item.pointer, true);
        return;
      }
      view.setUint16(slot + 2, item.type, true); view.setUint32(slot + 4, item.count, true);
      if (item.bytes.length <= 4) out.set(item.bytes, slot + 8);
      else { view.setUint32(slot + 8, dataAt, true); out.set(item.bytes, dataAt); dataAt += item.bytes.length + (item.bytes.length & 1); }
    });
    view.setUint32(at + 2 + all.length * 12, 0, true); // no next IFD
  };
  writeIfd(ifd0At, ifd0, { tag: 0x8769, value: exifAt });
  writeIfd(exifAt, exif);
  return out;
}

/**
 * JPEG bytes with an Exif APP1 holding `tiff`, placed after the JFIF APP0 when there is one (JFIF readers expect APP0
 * first), else straight after SOI. A JPEG that already has an Exif APP1 is returned as it is (no second, contradicting
 * block). The coded picture is untouched.
 */
export function withExifJpeg(bytes: Uint8Array, tiff: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('The encoded JPEG is invalid, so no camera details were added.');
  let at = 2, insertAt = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (marker === 0xe1 && bytes[at + 4] === 0x45 && bytes[at + 5] === 0x78 && bytes[at + 6] === 0x69 && bytes[at + 7] === 0x66) return bytes;
    if (marker === 0xe0 && at === 2) insertAt = at + 2 + length;
    at += 2 + length;
  }
  const segmentLength = 2 + 6 + tiff.length;
  if (segmentLength > 0xffff) throw new Error('The camera details are too large for one JPEG segment.');
  const out = new Uint8Array(bytes.length + 2 + segmentLength);
  out.set(bytes.subarray(0, insertAt), 0);
  out.set([0xff, 0xe1, segmentLength >> 8, segmentLength & 255, 0x45, 0x78, 0x69, 0x66, 0, 0], insertAt);
  out.set(tiff, insertAt + 10);
  out.set(bytes.subarray(insertAt), insertAt + 10 + tiff.length);
  return out;
}
