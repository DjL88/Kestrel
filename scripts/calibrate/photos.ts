/**
 * Reading the owner's photos for the calibration kit, in place and read-only: finding them, their EXIF and rating, the
 * preview V3 measures for culling, and the full-size picture the auto edit works on.
 *
 * Mirrors the V3 app (src/v3/engine/measureWorker.ts, editWorker.ts, engine.ts) with Node in place of the browser:
 *  - culling preview: the RAW's thumbnail JPEG, else its largest, else its small one; a picture file itself;
 *  - decode with jpeg-js (the browser uses createImageBitmap), turned by the JPEG's own orientation tag as the browser's
 *    imageOrientation 'from-image' does, then shrunk by an area average (the browser's resize is 'high' quality, so a
 *    score can differ from the app's by a point or so);
 *  - full size: a RAW developed by Kestrel's own develop (the WebAssembly the app ships, or the Rust crate with
 *    --engine cargo), a JPEG or PNG decoded and widened to 16 bits (times 257, nothing invented).
 * HEIC/HEIF: the app decodes it only where the browser can; here, on a Mac, `sips` (part of macOS) turns it into a JPEG
 * in a scratch folder inside --out, which is deleted straight after. Elsewhere HEIC is skipped and said so.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openAsBlob, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { inflateSync } from 'node:zlib';
import exifr from 'exifr';
import jpeg from 'jpeg-js';
import { parseImageExif, readEmbeddedRating } from '../../src/core/exifParser';
import { extractMidJpegPreview, extractMidRawPreview, extractRawPreview, extractSmallRawPreview, extractThumbRawPreview, rawOrientation } from '../../src/core/nefPreview';
import { shrinkArea } from '../../src/core/cullDetail';
import { isDevelopRawFile } from '../../src/core/rawFormats';
import { parseRgb16, type Rgb16Image } from '../../src/core/master16';
import { instantiateRawWasm } from '../../src/providers/wasiShim';
import { focusBoxFrom, kindFromName } from '../../src/v3/engine/helpers';
import type { V3Box, V3Kind } from '../../src/v3/contract';
import { orient, type Picture } from '../raw-gate/metrics';
import { xmpRatingText } from './stats';

export interface PhotoFile { path: string; name: string; kind: V3Kind; bytes: number }

export interface PhotoInfo {
  camera?: string; lens?: string; iso?: number; takenAt?: number; focusBox: V3Box | null;
  rating: number | null; rejected: boolean; ratingFrom: 'sidecar' | 'file' | null;
}

const SUPPORTED: readonly V3Kind[] = ['raw', 'jpeg', 'png', 'heic'];

/** Photos in a folder (and its sub-folders with recursive), in name order. Hidden files and our own output are skipped. */
export function findPhotos(folder: string, recursive: boolean, skip: (path: string) => boolean): { photos: PhotoFile[]; ignored: number } {
  const photos: PhotoFile[] = [];
  let ignored = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const path = join(dir, entry.name);
      if (skip(path)) continue;
      if (entry.isDirectory()) { if (recursive) walk(path); continue; }
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (ext === '.xmp' || ext === '.json' || ext === '.txt') continue;
      const kind = kindFromName(entry.name);
      if (!SUPPORTED.includes(kind) || (kind === 'raw' && !isDevelopRawFile(entry.name))) { ignored += 1; continue; }
      photos.push({ path, name: entry.name, kind, bytes: statSync(path).size });
    }
  };
  walk(folder);
  return { photos, ignored };
}

/** The file as a Blob that reads from disk only when asked (a 60 MB NEF is not loaded for its EXIF). */
export const fileBlob = (path: string): Promise<Blob> => openAsBlob(path);

/** An XMP sidecar next to the photo: name.xmp or name.ext.xmp, either case. */
function sidecarFor(path: string): string | null {
  const dir = dirname(path), stem = basename(path, extname(path)), name = basename(path);
  for (const candidate of [`${stem}.xmp`, `${stem}.XMP`, `${name}.xmp`, `${name}.XMP`]) {
    const p = join(dir, candidate);
    if (existsSync(p)) return p;
  }
  return null;
}

export async function readInfo(photo: PhotoFile): Promise<PhotoInfo> {
  const blob = await fileBlob(photo.path);
  const meta = await parseImageExif(blob, photo.name).catch(() => null);
  let rating: number | null = meta?.rating ?? null;
  let rejected = meta?.rejectedByMetadata === true;
  let ratingFrom: PhotoInfo['ratingFrom'] = rating !== null || rejected ? 'file' : null;
  // A sidecar is what Lightroom, Bridge and darktable write for a RAW; it wins over the camera's own rating.
  const sidecar = sidecarFor(photo.path);
  if (sidecar) {
    const text = xmpRatingText(readFileSync(sidecar, 'utf8'));
    if (text !== null) {
      const read = readEmbeddedRating(text, undefined);
      rating = read.rating ?? null;
      rejected = read.rejectedByMetadata === true;
      ratingFrom = 'sidecar';
    }
  }
  const takenAt = meta?.capturedAtUtcMs ?? meta?.capturedAtMs;
  return {
    ...(meta?.camera ? { camera: meta.camera } : {}),
    ...(meta?.lens ? { lens: meta.lens } : {}),
    ...(meta?.iso ? { iso: meta.iso } : {}),
    ...(typeof takenAt === 'number' && Number.isFinite(takenAt) ? { takenAt } : {}),
    focusBox: focusBoxFrom(meta?.cameraFocus?.uprightArea),
    rating, rejected, ratingFrom,
  };
}

// ---------------------------------------------------------------- 8-bit pictures

export interface Rgba { width: number; height: number; data: Uint8ClampedArray }

async function jpegOrientation(bytes: Uint8Array): Promise<number> {
  const o = await exifr.orientation(bytes).catch(() => undefined);
  return typeof o === 'number' && o >= 1 && o <= 8 ? o : 1;
}

/** A JPEG decoded to RGBA, upright by its own orientation tag. */
export async function decodeJpeg(bytes: Uint8Array): Promise<Rgba> {
  const d = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 200, maxMemoryUsageInMB: 4096 });
  const turned = orient({ width: d.width, height: d.height, channels: 4, data: d.data, max: 255 }, await jpegOrientation(bytes));
  return { width: turned.width, height: turned.height, data: new Uint8ClampedArray(turned.data.buffer, turned.data.byteOffset, turned.data.byteLength) };
}

/** Area-average shrink so the long edge is at most maxEdge (V3's fitLongEdge sizes). */
export function shrinkRgba(img: Rgba, maxEdge: number): Rgba {
  const long = Math.max(img.width, img.height);
  if (long <= maxEdge) return img;
  const s = maxEdge / long;
  const w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * img.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * img.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy += 1) for (let xx = x0, i = (yy * img.width + x0) * 4; xx < x1; xx += 1, i += 4) { r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n += 1; }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

export function encodeJpeg(img: Rgba, quality = 85): Buffer {
  return jpeg.encode({ width: img.width, height: img.height, data: img.data }, quality).data as Buffer;
}

// ---------------------------------------------------------------- PNG (the owner's masks; photos saved as PNG)

/** Minimal PNG reader: 8 or 16-bit, grey / grey+alpha / RGB / RGBA / palette, not interlaced. */
export function decodePng(buf: Uint8Array): Rgba {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8, width = 0, height = 0, depth = 8, type = 0, interlace = 0;
  const idat: Buffer[] = [];
  let palette: Buffer | null = null;
  while (pos < b.length) {
    const len = b.readUInt32BE(pos), kind = b.toString('ascii', pos + 4, pos + 8), data = b.subarray(pos + 8, pos + 8 + len);
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') palette = Buffer.from(data);
    else if (kind === 'IDAT') idat.push(Buffer.from(data));
    else if (kind === 'IEND') break;
    pos += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG not supported');
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!channels || (depth !== 8 && depth !== 16)) throw new Error(`unsupported PNG (type ${type}, depth ${depth})`);
  const bpp = channels * (depth / 8), stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y += 1) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, up = y > 0 ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y > 0 ? px[(y - 1) * stride + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      px[y * stride + x] = v & 255;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4), step = depth / 8;
  for (let i = 0; i < width * height; i += 1) {
    const at = (k: number) => px[i * bpp + k * step];
    let r: number, g: number, bl: number, al = 255;
    if (type === 0) { r = g = bl = at(0); }
    else if (type === 4) { r = g = bl = at(0); al = at(1); }
    else if (type === 2) { r = at(0); g = at(1); bl = at(2); }
    else if (type === 6) { r = at(0); g = at(1); bl = at(2); al = at(3); }
    else { const p = at(0) * 3; r = palette?.[p] ?? 0; g = palette?.[p + 1] ?? 0; bl = palette?.[p + 2] ?? 0; }
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = bl; out[i * 4 + 3] = al;
  }
  return { width, height, data: out };
}

export async function decodePicture(bytes: Uint8Array): Promise<Rgba> {
  return bytes[0] === 0x89 && bytes[1] === 0x50 ? decodePng(bytes) : decodeJpeg(bytes);
}

// ---------------------------------------------------------------- HEIC through macOS sips

/** A HEIC as JPEG bytes via macOS `sips`, through a scratch file that is removed at once; null where sips is missing. */
export function heicToJpeg(path: string, scratchDir: string): { bytes: Uint8Array | null; problem: string | null } {
  if (process.platform !== 'darwin') return { bytes: null, problem: 'HEIC is read only on a Mac (through sips); on Windows it is skipped' };
  mkdirSync(scratchDir, { recursive: true });
  const target = join(scratchDir, `heic-${process.pid}-${Date.now()}.jpg`);
  try {
    const run = spawnSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', path, '--out', target], { stdio: ['ignore', 'ignore', 'pipe'] });
    if (run.status !== 0 || !existsSync(target)) return { bytes: null, problem: 'sips could not read this HEIC' };
    return { bytes: new Uint8Array(readFileSync(target)), problem: null };
  } finally {
    rmSync(target, { force: true });
  }
}

// ---------------------------------------------------------------- the culling preview (as measureWorker.ts)

/**
 * The picture V3 measures for culling, upright, at most maxEdge on the long side, and (`detail`) the larger picture it
 * came from when that is the camera's 1,000-2,048 px mid preview, for the burst-ranking detail measure.
 */
export async function cullPreview(photo: PhotoFile, maxEdge: number, scratchDir: string): Promise<{ picture: Rgba | null; problem: string | null; from: string; detail?: Rgba }> {
  let bytes: Uint8Array | null = null;
  let from = 'the picture itself';
  // As measureWorker.ts: the camera's mid preview first (a RAW's 1,620 px JPEG, or a camera JPEG's own copy at its end).
  if (photo.kind === 'raw' || photo.kind === 'jpeg') {
    const blob = await fileBlob(photo.path);
    const mid = await (photo.kind === 'raw' ? extractMidRawPreview(blob) : extractMidJpegPreview(blob)).catch(() => null);
    if (mid) {
      try {
        const detail = await decodeJpeg(new Uint8Array(await mid.arrayBuffer()));
        return { picture: shrinkArea(detail, maxEdge), problem: null, from: photo.kind === 'raw' ? 'embedded mid preview' : "the camera's own smaller copy", detail };
      } catch {
        // fall through to the usual preview
      }
    }
  }
  if (photo.kind === 'raw') {
    const blob = await fileBlob(photo.path);
    const tries: [string, (b: Blob) => Promise<Blob | null>][] = [['embedded thumbnail', extractThumbRawPreview], ['embedded preview', extractRawPreview], ['small embedded preview', extractSmallRawPreview]];
    for (const [label, take] of tries) {
      const found = await take(blob).catch(() => null);
      if (found) { bytes = new Uint8Array(await found.arrayBuffer()); from = label; break; }
    }
    if (!bytes) return { picture: null, problem: 'no embedded preview (the app would develop the sensor data; not done here)', from: 'none' };
  } else if (photo.kind === 'heic') {
    const out = heicToJpeg(photo.path, scratchDir);
    if (!out.bytes) return { picture: null, problem: out.problem, from: 'none' };
    bytes = out.bytes;
    from = 'the picture (HEIC through sips)';
  } else {
    bytes = new Uint8Array(readFileSync(photo.path));
  }
  try {
    return { picture: shrinkRgba(await decodePicture(bytes), maxEdge), problem: null, from };
  } catch (error) {
    return { picture: null, problem: `could not decode (${(error as Error).message})`, from };
  }
}

// ---------------------------------------------------------------- full size, 16-bit

export type Engine = 'wasm' | 'cargo';

let wasmModule: WebAssembly.Module | null = null;
let cargoBinary: string | null = null;

/** The RAW developed by Kestrel with no edits: the same develop as the app (WASM) or the desktop's native code (cargo). */
export async function developRaw(path: string, engine: Engine, root: string, scratchDir: string): Promise<Rgb16Image> {
  let out: Uint8Array;
  if (engine === 'wasm') {
    wasmModule ??= new WebAssembly.Module(readFileSync(join(root, 'src/assets/wasm/kestrel_raw.wasm')));
    const raw = await instantiateRawWasm(wasmModule); // a fresh instance per file, so its memory is let go
    out = raw.develop16(new Uint8Array(readFileSync(path)));
  } else {
    const crate = join(root, 'crates/kestrel-raw');
    if (!cargoBinary) {
      const built = spawnSync('cargo', ['build', '--release', '--example', 'develop_full16'], { cwd: crate, stdio: 'inherit', shell: process.platform === 'win32' });
      if (built.status !== 0) throw new Error('cargo build --release --example develop_full16 failed');
      const exe = process.platform === 'win32' ? 'develop_full16.exe' : 'develop_full16';
      cargoBinary = [join(crate, 'target/release/examples', exe), join(root, 'target/release/examples', exe)].find(existsSync) ?? null;
      if (!cargoBinary) throw new Error('develop_full16 was built but not found');
    }
    mkdirSync(scratchDir, { recursive: true });
    const scratch = join(scratchDir, `develop-${process.pid}.rgb16`);
    try {
      const run = spawnSync(cargoBinary, [path, scratch], { stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 24 });
      if (run.status !== 0) throw new Error(`develop_full16 failed: ${String(run.stderr).slice(0, 300)}`);
      out = new Uint8Array(readFileSync(scratch));
    } finally {
      rmSync(scratch, { force: true });
    }
  }
  const buffer = out.byteOffset === 0 && out.byteLength === out.buffer.byteLength ? out.buffer as ArrayBuffer : out.slice().buffer;
  return parseRgb16(buffer, true);
}

/** A JPEG / PNG / HEIC at full size, upright, widened to 16 bits as the app's decodeFullToRgb16 does. */
export async function pictureToRgb16(photo: PhotoFile, scratchDir: string): Promise<Rgb16Image> {
  let bytes: Uint8Array;
  if (photo.kind === 'heic') {
    const out = heicToJpeg(photo.path, scratchDir);
    if (!out.bytes) throw new Error(out.problem ?? 'HEIC not readable');
    bytes = out.bytes;
  } else bytes = new Uint8Array(readFileSync(photo.path));
  const img = await decodePicture(bytes);
  const data = new Uint16Array(img.width * img.height * 3);
  for (let p = 0, i = 0; p < data.length; p += 3, i += 4) { data[p] = img.data[i] * 257; data[p + 1] = img.data[i + 1] * 257; data[p + 2] = img.data[i + 2] * 257; }
  return { width: img.width, height: img.height, data };
}

/** The camera's own JPEG inside a RAW, decoded, plus the RAW's orientation tag (for the RAW-vs-camera comparison). */
export async function cameraJpeg(path: string): Promise<{ picture: Picture; orientation: number | null } | null> {
  const blob = await fileBlob(path);
  const preview = await extractRawPreview(blob).catch(() => null);
  if (!preview) return null;
  const bytes = new Uint8Array(await preview.arrayBuffer());
  const d = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 200, maxMemoryUsageInMB: 4096 });
  return { picture: { width: d.width, height: d.height, channels: 3, data: d.data, max: 255 }, orientation: await rawOrientation(blob) };
}

export const asPicture = (img: Rgb16Image): Picture => ({ width: img.width, height: img.height, channels: 3, data: img.data, max: 65535 });
