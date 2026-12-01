/**
 * Where the camera itself says it focused, read from the maker note the camera wrote into the file. Pure: bytes in,
 * a small record out, nothing guessed. It reads, at the offsets ExifTool's public tag tables document:
 * - Nikon's AFInfo2 record (Expeed 6 and Expeed 7 bodies, the Z 8, Z 9, Z f, Z6III, Z50II and Z5II included);
 * - Sony's FocusLocation (0x2027, or FocusLocation2 0x204A), with FocusFrameSize (0x2037) when the camera recorded one
 *   (JPEG and ARW);
 * - Canon EOS AFInfo2 (0x0026): the AF points in focus, else the selected ones (JPEG and CR2; CR3 keeps its maker note
 *   in its own box, not read yet).
 * Other makers and other layouts give `null`, which means "the file does not say" and is never shown as a focus miss.
 *
 * `area` is the camera's own coordinates, as fractions of the frame the camera measured it in (the sensor, before any
 * rotation for a portrait photo). `uprightArea` is the same box turned by the file's EXIF Orientation, so it lands on the
 * picture as it is shown; it is absent when the orientation is one InFlight cannot read, so a box is never drawn askew.
 */

export type CameraAfAreaMode = 'pinpoint' | 'single' | 'dynamic' | 'wide-s' | 'wide-l' | 'wide-custom' | 'auto' | '3d-tracking';

export interface CameraFocus {
  /** Which record this came from, so a reader for one maker cannot be confused with another's. */
  source: 'nikon-afinfo2' | 'sony-focus-location' | 'canon-afinfo2';
  /** True when the camera recorded only a point (Sony without a focus frame size): `area` is then that one pixel. */
  point?: true;
  /** The AF-area mode active when the shutter fired. Absent when the code is one InFlight does not know. */
  areaMode?: CameraAfAreaMode;
  /** The camera's own focus verdict, when it records one: true for "in focus", false for "out of focus". */
  focusConfirmed?: boolean;
  /** The AF area's top-left corner and size, each a fraction (0 to 1) of the frame. Absent when the camera chose
   * points from its auto-area grid without recording a position. */
  area?: FocusArea;
  /** `area` turned to the picture as shown (after the EXIF Orientation). Absent when there is no area, or the
   * orientation is unreadable. Records read before this field existed lack it too. */
  uprightArea?: FocusArea;
}

export interface FocusArea { x: number; y: number; width: number; height: number }

const ORIENTATION_WORDS: Record<string, number> = {
  'horizontal (normal)': 1, 'mirror horizontal': 2, 'rotate 180': 3, 'mirror vertical': 4,
  'mirror horizontal and rotate 270 cw': 5, 'rotate 90 cw': 6, 'mirror horizontal and rotate 90 cw': 7, 'rotate 270 cw': 8,
};

/** The EXIF Orientation as its number (1 to 8), from the number or exifr's words. Missing means 1, as EXIF says;
 * anything else unreadable gives null. */
export function orientationCode(value: unknown): number | null {
  if (value === undefined || value === null) return 1;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 && value <= 8 ? value : null;
  if (typeof value === 'string') return ORIENTATION_WORDS[value.trim().toLowerCase()] ?? null;
  return null;
}

/** Turns a box measured on the sensor into the picture as shown, for EXIF Orientation 1 to 8. */
export function orientFocusArea(area: FocusArea, orientation: number): FocusArea {
  const { x, y, width: w, height: h } = area;
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  const box = (bx: number, by: number, bw: number, bh: number): FocusArea => ({ x: round(bx), y: round(by), width: round(bw), height: round(bh) });
  switch (orientation) {
    case 2: return box(1 - x - w, y, w, h);
    case 3: return box(1 - x - w, 1 - y - h, w, h);
    case 4: return box(x, 1 - y - h, w, h);
    case 5: return box(y, x, h, w);
    case 6: return box(1 - y - h, x, h, w);
    case 7: return box(1 - y - h, 1 - x - w, h, w);
    case 8: return box(y, 1 - x - w, h, w);
    default: return box(x, y, w, h);
  }
}

type Read16 = (at: number) => number;

function tiffReader(bytes: Uint8Array, base: number): { u16: Read16; u32: (at: number) => number } | null {
  if (bytes.length < base + 8) return null;
  const order = String.fromCharCode(bytes[base], bytes[base + 1]);
  if (order !== 'MM' && order !== 'II') return null;
  const big = order === 'MM';
  const u16 = (at: number) => {
    const p = base + at;
    if (p < base || p + 2 > bytes.length) return -1;
    return big ? (bytes[p] << 8) | bytes[p + 1] : bytes[p] | (bytes[p + 1] << 8);
  };
  const u32 = (at: number) => {
    const p = base + at;
    if (p < base || p + 4 > bytes.length) return -1;
    const b = [bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]];
    const [a, c, d, e] = big ? b : b.reverse();
    return ((a << 24) >>> 0) + (c << 16) + (d << 8) + e;
  };
  return u16(2) === 42 ? { u16, u32 } : null;
}

/** The bytes of one tag in a Nikon type-3 maker note ("Nikon\0", version, then its own TIFF header), or null. */
function nikonTag(makerNote: Uint8Array, wanted: number): { bytes: Uint8Array; u16: Read16 } | null {
  const head = String.fromCharCode(...makerNote.subarray(0, 6));
  if (head !== 'Nikon\0') return null;
  const base = 10;
  const tiff = tiffReader(makerNote, base);
  if (!tiff) return null;
  const ifd = tiff.u32(4);
  const count = tiff.u16(ifd);
  if (ifd < 8 || count <= 0 || count > 512) return null;
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (tiff.u16(entry) !== wanted) continue;
    const type = tiff.u16(entry + 2), length = tiff.u32(entry + 4);
    if (type !== 7 || length <= 0 || length > 4096) return null;
    const start = length <= 4 ? base + entry + 8 : base + tiff.u32(entry + 8);
    if (start < base || start + length > makerNote.length) return null;
    const bytes = makerNote.subarray(start, start + length);
    const big = makerNote[base] === 0x4d;
    return { bytes, u16: (at) => (at + 2 > bytes.length ? -1 : big ? (bytes[at] << 8) | bytes[at + 1] : bytes[at] | (bytes[at + 1] << 8)) };
  }
  return null;
}

/** Nikon's hybrid-AF area codes (Z bodies), from ExifTool's AFInfo2V0300/V0400 tables. */
const NIKON_AREA_MODES: Record<number, CameraAfAreaMode> = {
  192: 'pinpoint', 193: 'single', 194: 'dynamic', 195: 'wide-s', 196: 'wide-l', 197: 'auto', 199: 'auto',
  204: 'dynamic', 205: 'dynamic', 206: 'dynamic', 207: '3d-tracking', 208: 'wide-custom',
};

/** AFInfo2 (maker-note tag 0x00B7) from a Nikon Expeed 6 or Expeed 7 body. Other versions give null. */
export function parseNikonAfInfo2(record: Uint8Array, u16: Read16): CameraFocus | null {
  if (record.length < 0x36) return null;
  const version = String.fromCharCode(...record.subarray(0, 4));
  const expeed7 = /^040[012]$/.test(version);
  if (!expeed7 && !/^030[01]$/.test(version)) return null;
  if (expeed7 && record.length < 0x4b) return null;
  const at = expeed7 ? 0x3e : 0x2a;
  const result: CameraFocus = { source: 'nikon-afinfo2' };
  const mode = NIKON_AREA_MODES[record[5]];
  if (mode && record[4] === 2) result.areaMode = mode;
  if (expeed7 && (record[0x4a] === 0 || record[0x4a] === 1)) result.focusConfirmed = record[0x4a] === 1;
  const [imageW, imageH, centreX, centreY, areaW, areaH] = [0, 2, 4, 6, 8, 10].map((offset) => u16(at + offset));
  const coordinates = record[7] === 1;
  if (coordinates && imageW > 0 && imageH > 0 && centreX > 0 && centreY > 0 && centreX <= imageW && centreY <= imageH && areaW > 0 && areaH > 0) {
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    const x = clamp((centreX - areaW / 2) / imageW), y = clamp((centreY - areaH / 2) / imageH);
    const right = clamp((centreX + areaW / 2) / imageW), bottom = clamp((centreY + areaH / 2) / imageH);
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    result.area = { x: round(x), y: round(y), width: round(right - x), height: round(bottom - y) };
  }
  return result.areaMode || result.area || result.focusConfirmed !== undefined ? result : null;
}

/**
 * Where the camera focused, from a file's maker note. `make` is the EXIF Make. Returns null when the maker is not one
 * InFlight reads yet, or the record is missing, unknown or damaged: never a guess.
 */
export function readCameraFocus(makerNote: Uint8Array | undefined | null, make: unknown, orientation?: unknown): CameraFocus | null {
  if (!(makerNote instanceof Uint8Array) || typeof make !== 'string') return null;
  if (!/^nikon/i.test(make.trim())) return null;
  try {
    const tag = nikonTag(makerNote, 0x00b7);
    const focus = tag ? parseNikonAfInfo2(tag.bytes, tag.u16) : null;
    const code = orientationCode(orientation);
    if (focus?.area && code !== null) focus.uprightArea = orientFocusArea(focus.area, code);
    return focus;
  } catch {
    return null;
  }
}

// ---- Sony and Canon: maker notes whose offsets count from the file's own TIFF header ---------------------------------
//
// Unlike Nikon's, these maker notes have no TIFF header of their own: a value longer than four bytes is found at an
// offset from the start of the EXIF TIFF block (ExifTool MakerNotes.pm, MakerNoteSony and MakerNoteCanon). So they are
// read from that block, not from the maker note's bytes alone.

/** The EXIF TIFF block: a JPEG's APP1 "Exif" segment, or the start of a TIFF-based RAW (ARW, CR2). Null otherwise. */
export function exifTiffOf(head: Uint8Array): Uint8Array | null {
  if (head.length >= 8 && ((head[0] === 0x49 && head[1] === 0x49) || (head[0] === 0x4d && head[1] === 0x4d))) return head;
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= head.length && head[at] === 0xff) {
    const marker = head[at + 1];
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = (head[at + 2] << 8) | head[at + 3];
    if (length < 2) return null;
    if (marker === 0xe1 && at + 10 <= head.length && String.fromCharCode(...head.subarray(at + 4, at + 10)) === 'Exif\0\0') {
      return head.subarray(at + 10, Math.min(head.length, at + 2 + length));
    }
    at += 2 + length;
  }
  return null;
}

interface IfdEntry { tag: number; type: number; count: number; valueAt: number }
const TYPE_BYTES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

/** The entries of the IFD at `at` (offsets from the TIFF block's start), or null when it does not look like one. */
function ifdEntries(tiff: Uint8Array, big: boolean, at: number): IfdEntry[] | null {
  const r = reader(tiff, big);
  const count = r.u16(at);
  if (count <= 0 || count > 512 || at + 2 + count * 12 > tiff.length) return null;
  const out: IfdEntry[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = at + 2 + i * 12;
    const type = r.u16(entry + 2), n = r.u32(entry + 4);
    const size = TYPE_BYTES[type];
    if (!size || n < 0) return null;
    out.push({ tag: r.u16(entry), type, count: n, valueAt: size * n <= 4 ? entry + 8 : r.u32(entry + 8) });
  }
  return out;
}

function reader(bytes: Uint8Array, big: boolean) {
  const u16 = (p: number) => (p < 0 || p + 2 > bytes.length ? -1 : big ? (bytes[p] << 8) | bytes[p + 1] : bytes[p] | (bytes[p + 1] << 8));
  const s16 = (p: number) => { const v = u16(p); return v < 0 ? Number.NaN : v >= 0x8000 ? v - 0x10000 : v; };
  const u32 = (p: number) => {
    if (p < 0 || p + 4 > bytes.length) return -1;
    const b = big ? [bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]] : [bytes[p + 3], bytes[p + 2], bytes[p + 1], bytes[p]];
    return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
  };
  return { u16, s16, u32 };
}

/** Where the maker note's bytes are in the TIFF block, and the block's byte order; null when there is none. */
function makerNoteIn(tiff: Uint8Array): { start: number; length: number; big: boolean } | null {
  if (tiff.length < 8) return null;
  const order = String.fromCharCode(tiff[0], tiff[1]);
  if (order !== 'MM' && order !== 'II') return null;
  const big = order === 'MM';
  const r = reader(tiff, big);
  if (r.u16(2) !== 42) return null;
  const exifIfd = ifdEntries(tiff, big, r.u32(4))?.find((e) => e.tag === 0x8769);
  if (!exifIfd) return null;
  const note = ifdEntries(tiff, big, r.u32(exifIfd.valueAt))?.find((e) => e.tag === 0x927c);
  if (!note || note.valueAt <= 0 || note.valueAt + note.count > tiff.length) return null;
  return { start: note.valueAt, length: note.count, big };
}

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
function fractionBox(left: number, top: number, right: number, bottom: number, w: number, h: number): FocusArea | null {
  const x = clamp01(left / w), y = clamp01(top / h), r = clamp01(right / w), b = clamp01(bottom / h);
  return r > x && b > y ? { x: round4(x), y: round4(y), width: round4(r - x), height: round4(b - y) } : null;
}

/** Sony FocusLocation: [image width, image height, x, y] in that image's pixels; FocusFrameSize: [w, h, valid]. */
export function parseSonyFocus(location: readonly number[], frame: readonly number[] | null): CameraFocus | null {
  const [w, h, x, y] = location;
  if (!(w > 0 && h > 0 && x >= 0 && y >= 0 && x <= w && y <= h)) return null;
  // ExifTool: "If the focus location information cannot be obtained, the centre of the image will be used." The exact
  // centre therefore does not say where the camera focused, so it is not shown as if it did.
  if (Math.abs(x - w / 2) <= 1 && Math.abs(y - h / 2) <= 1) return null;
  if (frame && frame[2] && frame[0] > 0 && frame[1] > 0) {
    const area = fractionBox(x - frame[0] / 2, y - frame[1] / 2, x + frame[0] / 2, y + frame[1] / 2, w, h);
    if (area) return { source: 'sony-focus-location', area };
  }
  const area = fractionBox(Math.min(x, w - 1), Math.min(y, h - 1), Math.min(x, w - 1) + 1, Math.min(y, h - 1) + 1, w, h);
  return area ? { source: 'sony-focus-location', point: true, area } : null;
}

/** Canon AFInfo2's AF-area modes, from ExifTool's Canon::AFInfo2 table, in InFlight's own words. */
const CANON_AREA_MODES: Record<number, CameraAfAreaMode> = { 1: 'dynamic', 2: 'single', 4: 'auto', 7: 'wide-s', 8: 'dynamic', 9: 'pinpoint', 10: 'dynamic', 14: 'wide-l' };

/**
 * Canon EOS AFInfo2 as int16 words: mode, point count N, AF image size, then N widths, heights, X and Y (from the image
 * centre, Y upwards on EOS bodies), then the in-focus and selected point bits. The box covers the points in focus, else
 * the selected ones; none: no box.
 */
export function parseCanonAfInfo2(words: readonly number[]): CameraFocus | null {
  const n = words[2], afW = words[6], afH = words[7];
  const bitWords = Math.floor((n + 15) / 16);
  if (!(n > 0 && n <= 1024 && afW > 0 && afH > 0) || words.length < 8 + 4 * n + bitWords) return null;
  const signed = (v: number) => (v >= 0x8000 ? v - 0x10000 : v);
  const bits = (from: number) => {
    const on: number[] = [];
    if (words.length < from + bitWords) return on;
    for (let p = 0; p < n; p += 1) if ((words[from + Math.floor(p / 16)] >> (p % 16)) & 1) on.push(p);
    return on;
  };
  const inFocus = bits(8 + 4 * n), selected = bits(8 + 4 * n + bitWords);
  const points = inFocus.length ? inFocus : selected;
  const result: CameraFocus = { source: 'canon-afinfo2' };
  const mode = CANON_AREA_MODES[words[1]];
  if (mode) result.areaMode = mode;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of points) {
    const pw = signed(words[8 + p]), ph = signed(words[8 + n + p]);
    if (!(pw > 0 && ph > 0)) continue;
    const cx = afW / 2 + signed(words[8 + 2 * n + p]), cy = afH / 2 - signed(words[8 + 3 * n + p]);
    left = Math.min(left, cx - pw / 2); right = Math.max(right, cx + pw / 2);
    top = Math.min(top, cy - ph / 2); bottom = Math.max(bottom, cy + ph / 2);
  }
  if (Number.isFinite(left)) {
    const area = fractionBox(left, top, right, bottom, afW, afH);
    if (area) result.area = area;
  }
  return result.area || result.areaMode ? result : null;
}

/**
 * Where a Sony or Canon EOS camera focused, from the file's EXIF TIFF block (`exifTiffOf`). `make` and `model` are the
 * EXIF Make and Model. Null when the maker or record is not one InFlight reads, or it is damaged: never a guess.
 */
export function readCameraFocusFromTiff(tiff: Uint8Array | null | undefined, make: unknown, model: unknown, orientation?: unknown): CameraFocus | null {
  if (!(tiff instanceof Uint8Array) || typeof make !== 'string') return null;
  const sony = /^sony/i.test(make.trim()), canon = /^canon/i.test(make.trim());
  if (!sony && !canon) return null;
  try {
    const note = makerNoteIn(tiff);
    if (!note) return null;
    let focus: CameraFocus | null = null;
    if (sony) {
      const head = String.fromCharCode(...tiff.subarray(note.start, note.start + 9));
      const at = /^SONY (DSC|CAM) $/.test(head) ? note.start + 12 : tiff[note.start] === 1 && tiff[note.start + 1] === 0 ? -1 : note.start;
      if (at < 0) return null;
      // ExifTool reads Sony maker notes in either byte order ("Unknown"): the file's own first, then the other.
      for (const big of [note.big, !note.big]) {
        const entries = ifdEntries(tiff, big, at);
        if (!entries) continue;
        const r = reader(tiff, big);
        const words = (tag: number, count: number) => {
          const e = entries.find((entry) => entry.tag === tag && entry.type === 3 && entry.count === count);
          return e ? Array.from({ length: count }, (_, i) => r.u16(e.valueAt + 2 * i)) : null;
        };
        const location = words(0x2027, 4) ?? words(0x204a, 4);
        if (!location) continue;
        focus = parseSonyFocus(location, words(0x2037, 3));
        break;
      }
    } else {
      if (typeof model !== 'string' || !/EOS/i.test(model)) return null; // Y runs the other way on PowerShot models
      const entry = ifdEntries(tiff, note.big, note.start)?.find((e) => e.tag === 0x0026 && (e.type === 3 || e.type === 8));
      if (!entry || entry.count > 8192 || entry.valueAt + entry.count * 2 > tiff.length) return null;
      const r = reader(tiff, note.big);
      focus = parseCanonAfInfo2(Array.from({ length: entry.count }, (_, i) => r.u16(entry.valueAt + 2 * i)));
    }
    const code = orientationCode(orientation);
    if (focus?.area && code !== null) focus.uprightArea = orientFocusArea(focus.area, code);
    return focus;
  } catch {
    return null;
  }
}
