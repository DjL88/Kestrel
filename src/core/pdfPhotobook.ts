import { collageSlotPlacement, MAX_COLLAGE_PAGES } from './collage';
import {
  DEFAULT_PHOTOBOOK_DPI, framePixelReports, photobookTrimMm,
  type FramePixelReport, type PageOrientation, type PhotobookPageSize,
} from './collagePixels';

/**
 * A minimal PDF 1.4 writer for the collage photobook: one PDF page per collage page, every photo embedded as its own
 * JPEG (DCTDecode) at its real pixel size, never re-encoded or resampled. Pages carry MediaBox, BleedBox and TrimBox
 * (bleed optional, for example 3 mm). Frames that touch the trimmed page edge run out into the bleed. A blurred
 * background is drawn from a JPEG the caller has already blurred at render time. Not certified PDF/X; RGB or grey only.
 * No dependency: package.json has no MIT/Apache PDF library, so this writes the file format directly.
 */

export interface PhotobookImage {
  /** Baseline or progressive JPEG bytes (RGB or greyscale). Embedded unchanged. */
  jpeg: Uint8Array;
}
export interface PhotobookFrame {
  /** Page percent of the trimmed page (same units as collage frames). */
  x: number; y: number; w: number; h: number;
  image: PhotobookImage | null;
  zoom?: number; panX?: number; panY?: number;
}
export interface PhotobookPage {
  /** Solid fill behind everything (also the fallback under a background image). */
  backgroundColour: string;
  /** Already blurred (and dimmed) at render time; drawn to cover the whole page, bleed included. */
  backgroundImage?: PhotobookImage | null;
  /** Gap between frames in page percent; each frame is inset by half of it. */
  gap?: number;
  frames: PhotobookFrame[];
}
export interface PhotobookOptions {
  size: PhotobookPageSize;
  orientation?: PageOrientation;
  /** 0–10 mm. */
  bleedMm?: number;
  /** Target print resolution for the pixel check (300 by default). Images are never resampled to it. */
  dpi?: number;
}
export interface PhotobookWarning {
  page: number;
  /** 1-based frame number; 0 is the background image. */
  frame: number;
  key: 'photobook.frame.upsized';
  effectivePpi: number;
  upsizeFactor: number;
}
export interface PhotobookResult {
  bytes: Uint8Array;
  pageCount: number;
  imageCount: number;
  mediaBoxPt: [number, number, number, number];
  trimBoxPt: [number, number, number, number];
  /** Pixel reports per page (frames with images only, in frame order). */
  reports: FramePixelReport[][];
  /** Frames whose photo would be enlarged in print. Always returned, never hidden. */
  warnings: PhotobookWarning[];
}

export interface JpegInfo { width: number; height: number; components: 1 | 3 | 4; bitsPerComponent: number; adobeTransform: number | null }

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Read size and colour components from a JPEG's frame header. Throws a key when the bytes are not a usable JPEG. */
export function readJpegInfo(bytes: Uint8Array): JpegInfo {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('photobook.jpeg.notJpeg');
  let i = 2;
  let adobeTransform: number | null = null;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) throw new Error('photobook.jpeg.corrupt');
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) { i++; marker = bytes[i + 1]; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) throw new Error('photobook.jpeg.corrupt');
    const seg = i + 4;
    if (marker === 0xee && length >= 14 && String.fromCharCode(...bytes.subarray(seg, seg + 5)) === 'Adobe') adobeTransform = bytes[seg + 11];
    if (SOF.has(marker)) {
      const bitsPerComponent = bytes[seg];
      const height = (bytes[seg + 1] << 8) | bytes[seg + 2];
      const width = (bytes[seg + 3] << 8) | bytes[seg + 4];
      const components = bytes[seg + 5];
      if (!width || !height) throw new Error('photobook.jpeg.noSize');
      if (components !== 1 && components !== 3 && components !== 4) throw new Error('photobook.jpeg.unsupportedComponents');
      return { width, height, components, bitsPerComponent, adobeTransform };
    }
    i += 2 + length;
  }
  throw new Error('photobook.jpeg.noFrameHeader');
}

const ptPerMm = 72 / 25.4;
const num = (v: number) => { const s = v.toFixed(3); return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s; };
const box = (b: readonly number[]) => '[' + b.map(num).join(' ') + ']';
function rgb(hex: string): [number, number, number] {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) throw new Error('photobook.page.badColour');
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Write the photobook. Throws an error whose message is a key when the input cannot make a valid file. */
export function writePhotobookPdf(pages: readonly PhotobookPage[], options: PhotobookOptions): PhotobookResult {
  if (!pages.length || pages.length > MAX_COLLAGE_PAGES) throw new RangeError('photobook.pageCount');
  const bleedMm = options.bleedMm ?? 0;
  if (!Number.isFinite(bleedMm) || bleedMm < 0 || bleedMm > 10) throw new RangeError('photobook.bleed');
  const dpi = options.dpi ?? DEFAULT_PHOTOBOOK_DPI;
  if (!Number.isFinite(dpi) || dpi < 72 || dpi > 1200) throw new RangeError('photobook.dpi');
  const trim = photobookTrimMm(options.size, options.orientation ?? 'portrait');
  const bleed = bleedMm * ptPerMm;
  const trimW = trim.width * ptPerMm, trimH = trim.height * ptPerMm;
  const mediaW = trimW + 2 * bleed, mediaH = trimH + 2 * bleed;
  const mediaBoxPt: [number, number, number, number] = [0, 0, mediaW, mediaH];
  const trimBoxPt: [number, number, number, number] = [bleed, bleed, bleed + trimW, bleed + trimH];

  // Images: one XObject per distinct byte array, so a photo used twice is stored once.
  const images = new Map<Uint8Array, { id: number; info: JpegInfo; name: string; jpeg: Uint8Array }>();
  let nextId = 3;
  const imageFor = (img: PhotobookImage) => {
    let entry = images.get(img.jpeg);
    if (!entry) {
      const info = readJpegInfo(img.jpeg);
      if (info.components === 4) throw new Error('photobook.jpeg.cmykUnsupported');
      if (info.bitsPerComponent !== 8) throw new Error('photobook.jpeg.unsupportedDepth');
      entry = { id: nextId++, info, name: `Im${images.size}`, jpeg: img.jpeg };
      images.set(img.jpeg, entry);
    }
    return entry;
  };
  pages.forEach((page) => { if (page.backgroundImage) imageFor(page.backgroundImage); page.frames.forEach((f) => { if (f.image) imageFor(f.image); }); });

  const reports: FramePixelReport[][] = [];
  const warnings: PhotobookWarning[] = [];
  const pageIds = pages.map(() => { const id = nextId; nextId += 2; return id; });

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (b: Uint8Array) => { chunks.push(b); length += b.byteLength; };
  const text = (s: string) => push(enc.encode(s));
  const object = (id: number, body: string) => { offsets[id] = length; text(`${id} 0 obj\n${body}\nendobj\n`); };
  const stream = (id: number, dict: string, data: Uint8Array) => {
    offsets[id] = length;
    text(`${id} 0 obj\n<< ${dict} /Length ${data.byteLength} >>\nstream\n`); push(data); text('\nendstream\nendobj\n');
  };

  push(Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // %PDF-1.4 + binary marker
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`);
  for (const { id, info, jpeg } of images.values()) {
    stream(id, `/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /${info.components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode`, jpeg);
  }

  pages.forEach((page, p) => {
    const ops: string[] = [];
    const used = new Map<string, number>();
    const [r, g, b] = rgb(page.backgroundColour);
    ops.push(`q ${num(r)} ${num(g)} ${num(b)} rg 0 0 ${num(mediaW)} ${num(mediaH)} re f Q`);
    const draw = (img: PhotobookImage, rect: { x: number; y: number; w: number; h: number }, framing: Pick<PhotobookFrame, 'zoom' | 'panX' | 'panY'>) => {
      const e = imageFor(img);
      used.set(e.name, e.id);
      const place = collageSlotPlacement(e.info.width / e.info.height, rect.w / rect.h, framing);
      const iw = place.width * rect.w, ih = place.height * rect.h;
      const ix = rect.x + place.left * rect.w;
      const iy = rect.y + rect.h - place.top * rect.h - ih;
      ops.push(`q ${num(rect.x)} ${num(rect.y)} ${num(rect.w)} ${num(rect.h)} re W n ${num(iw)} 0 0 ${num(ih)} ${num(ix)} ${num(iy)} cm /${e.name} Do Q`);
    };
    if (page.backgroundImage) draw(page.backgroundImage, { x: 0, y: 0, w: mediaW, h: mediaH }, {});
    const gap = Math.max(0, Math.min(12, page.gap ?? 0));
    const pageReports: FramePixelReport[] = [];
    page.frames.forEach((f, index) => {
      if (![f.x, f.y, f.w, f.h].every(Number.isFinite) || f.w <= gap || f.h <= gap || f.x < 0 || f.y < 0 || f.x + f.w > 100.0001 || f.y + f.h > 100.0001) {
        throw new RangeError('photobook.frame.outsidePage');
      }
      if (!f.image) return;
      // Frame in page percent after the gap; edges on the trim line run into the bleed.
      const fx = f.x + gap / 2, fy = f.y + gap / 2, fw = f.w - gap, fh = f.h - gap;
      let left = bleed + fx / 100 * trimW, right = bleed + (fx + fw) / 100 * trimW;
      let top = bleed + trimH - fy / 100 * trimH, bottom = bleed + trimH - (fy + fh) / 100 * trimH;
      if (fx <= 1e-6) left = 0;
      if (fx + fw >= 100 - 1e-6) right = mediaW;
      if (fy <= 1e-6) top = mediaH;
      if (fy + fh >= 100 - 1e-6) bottom = 0;
      draw(f.image, { x: left, y: bottom, w: right - left, h: top - bottom }, f);
      const info = imageFor(f.image).info;
      const [report] = framePixelReports([{ id: String(index + 1), photoId: String(index + 1), w: fw, h: fh, zoom: f.zoom }], trim, dpi, () => ({ width: info.width, height: info.height }));
      pageReports.push(report);
      if (report.upsized) warnings.push({ page: p + 1, frame: index + 1, key: 'photobook.frame.upsized', effectivePpi: report.effectivePpi!, upsizeFactor: report.upsizeFactor! });
    });
    if (page.backgroundImage) {
      const info = imageFor(page.backgroundImage).info;
      const [report] = framePixelReports([{ id: '0', photoId: '0', w: 100, h: 100 }], { width: trim.width + 2 * bleedMm, height: trim.height + 2 * bleedMm }, dpi, () => ({ width: info.width, height: info.height }));
      // A blurred background is soft by design, so it is reported but not warned about.
      pageReports.unshift(report);
    }
    reports.push(pageReports);
    const id = pageIds[p];
    const xobjects = [...used.entries()].map(([name, oid]) => `/${name} ${oid} 0 R`).join(' ');
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox ${box(mediaBoxPt)} /BleedBox ${box(mediaBoxPt)} /TrimBox ${box(trimBoxPt)} ` +
      `/Resources << /ProcSet [/PDF /ImageC /ImageB]${xobjects ? ` /XObject << ${xobjects} >>` : ''} >> /Contents ${id + 1} 0 R >>`);
    stream(id + 1, '', enc.encode(ops.join('\n') + '\n'));
  });

  const xref = length;
  let table = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (let i = 1; i < nextId; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  text(table + `trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const bytes = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
  return { bytes, pageCount: pages.length, imageCount: images.size, mediaBoxPt, trimBoxPt, reports, warnings };
}
