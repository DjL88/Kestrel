/**
 * Proof for "Learn my style from my library", on lawful data only: CC0 RAWs from raw.pixls.us
 * (node scripts/fetch-raw-samples.mjs --raw-gate --exactness), never anyone's own photos.
 *
 *   cargo build --release --example style_proof_neutral --bin inflight-camera-profile   (in crates/kestrel-raw)
 *   node --import tsx scripts/style-calibration-proof.ts <work folder outside raw-samples>
 *
 * 1. Each RAW's neutral develop (the same `develop_rgb16` the desktop tool uses) is rendered through Kestrel's own
 *    slider maths (applyPhotoEdit) with a KNOWN recipe: a per-camera "person's style" plus per-photo variation. Some
 *    finals are cropped and resized, one is black and white, one has a brushed local edit. Each is written as a JPEG
 *    (quality 92, Software "Kestrel") beside a hard link of its RAW, in raw-samples/style-library/.
 * 2. The desktop tool's `style` command pairs, aligns and samples them (Rust).
 * 3. src/core/styleCalibration.ts fits each pair and aggregates per camera.
 * 4. The fitted recipes and aggregates are compared with the known ones; a markdown table is printed and written.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import jpeg from 'jpeg-js';
import { applyPhotoEdit, applyPhotoEditLinear, type PhotoEdit } from '../src/core/photoEdits';
import { FIT_KEYS, aggregate, fitPair, isFit, parsePairSamples, type FitKey, type PairFit } from '../src/core/styleCalibration';

const root = resolve(import.meta.dirname, '..');
const work = resolve(process.argv[2] ?? join(root, '..', 'style-proof'));
const crate = join(root, 'crates', 'kestrel-raw');
const samples = join(root, 'raw-samples');
const library = join(samples, 'style-library');
const neutralTool = join(crate, 'target', 'release', 'examples', 'style_proof_neutral');
const cli = join(crate, 'target', 'release', 'inflight-camera-profile');

/** The "person's" style per camera (what the calibration should find), in Kestrel slider units. */
const STYLE: Record<string, Partial<Record<FitKey, number>>> = {
  'Nikon Z 8': { exposure: 0.75, warmth: 0.15, contrast: 0.2, shadows: 0.3 },
  'Sony ILCE-7M4': { exposure: -0.3, colour: 0.2, highlights: -0.3, tint: 0.1 },
  'Ricoh PENTAX K-3 Mark III': { exposure: 0.4, vibrance: 0.3, warmth: -0.1, blacks: 0.2 },
};
const CAMERA_OF: Record<string, string> = {
  Nikon_Z8_high_efficiency_low: 'Nikon Z 8', Nikon_Z8_raw_high_efficiency_hight: 'Nikon Z 8', Nikon_Z8_raw_14_bit_lossless_compression: 'Nikon Z 8',
  'ILCE-7M4_DSC06681_APS-C-Raw-Compressed': 'Sony ILCE-7M4', _IMG0114: 'Ricoh PENTAX K-3 Mark III',
};
/** Per-photo variation around the style (deterministic). */
const JITTER: Partial<Record<FitKey, number>>[] = [
  {}, { exposure: 0.15 }, { exposure: -0.1, warmth: 0.05 }, { contrast: 0.1 }, { exposure: 0.1, colour: -0.05 }, { shadows: -0.1 },
];
/** Crops (fractions) and export widths; null = whole frame at full size. */
const FRAMES: ({ x: number; y: number; w: number; h: number; width: number } | null)[] = [
  null, { x: 0.1, y: 0.1, w: 0.8, h: 0.8, width: 1200 }, null, { x: 0.25, y: 0.05, w: 0.5, h: 0.75, width: 800 }, { x: 0, y: 0, w: 1, h: 1, width: 1024 }, { x: 0.05, y: 0.2, w: 0.6, h: 0.6, width: 1600 },
];

interface Img { width: number; height: number; data: Uint8ClampedArray }

function readRgb8(path: string): Img {
  const b = readFileSync(path);
  const width = b.readUInt32LE(0);
  const height = b.readUInt32LE(4);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = b[8 + i * 3]; data[i * 4 + 1] = b[9 + i * 3]; data[i * 4 + 2] = b[10 + i * 3]; data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function cropResize(img: Img, c: { x: number; y: number; w: number; h: number }, outWidth: number): Img {
  const x0 = c.x * img.width, y0 = c.y * img.height, cw = c.w * img.width, ch = c.h * img.height;
  const outHeight = Math.round((outWidth * ch) / cw);
  const data = new Uint8ClampedArray(outWidth * outHeight * 4);
  const sx = cw / outWidth, sy = ch / outHeight;
  for (let y = 0; y < outHeight; y += 1) {
    const ya = Math.floor(y0 + y * sy), yb = Math.max(ya + 1, Math.floor(y0 + (y + 1) * sy));
    for (let x = 0; x < outWidth; x += 1) {
      const xa = Math.floor(x0 + x * sx), xb = Math.max(xa + 1, Math.floor(x0 + (x + 1) * sx));
      const s = [0, 0, 0]; let n = 0;
      for (let yy = ya; yy < Math.min(img.height, yb); yy += 1) for (let xx = xa; xx < Math.min(img.width, xb); xx += 1) {
        const i = (yy * img.width + xx) * 4; s[0] += img.data[i]; s[1] += img.data[i + 1]; s[2] += img.data[i + 2]; n += 1;
      }
      const o = (y * outWidth + x) * 4;
      for (let k = 0; k < 3; k += 1) data[o + k] = Math.round(s[k] / Math.max(1, n));
      data[o + 3] = 255;
    }
  }
  return { width: outWidth, height: outHeight, data };
}

/** A minimal EXIF APP1 (IFD0 with Software only), so the pairing sees which software made the final. */
function withSoftware(jpegBytes: Buffer, software: string): Buffer {
  const text = Buffer.from(`${software}\0`, 'ascii');
  const tiff = Buffer.alloc(8 + 2 + 12 + 4 + text.length);
  tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0131, 10); tiff.writeUInt16LE(2, 12); tiff.writeUInt32LE(text.length, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  text.copy(tiff, 26);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
  const app1 = Buffer.alloc(4); app1.writeUInt16BE(0xffe1, 0); app1.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpegBytes.subarray(0, 2), app1, body, jpegBytes.subarray(2)]);
}

const add = (a: Partial<Record<FitKey, number>>, b: Partial<Record<FitKey, number>>) => {
  const out: Partial<Record<FitKey, number>> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k as FitKey] = Math.round(((out[k as FitKey] ?? 0) + (v as number)) * 1000) / 1000;
  return out;
};

if (!existsSync(cli) || !existsSync(neutralTool)) throw new Error('Build first: cargo build --release --example style_proof_neutral --bin inflight-camera-profile');
mkdirSync(work, { recursive: true });
rmSync(library, { recursive: true, force: true });
const known = new Map<string, { recipe: Partial<Record<FitKey, number>>; camera: string; frame: string; expect: string }>();
/** A learnt recipe passes when its render differs from the known recipe's by at most this many 8-bit levels RMS. */
const LOOK_TOLERANCE = 3;
const raws = readdirSync(samples).filter((f) => /\.(nef|arw|dng|cr3)$/i.test(f) && CAMERA_OF[basename(f, extname(f))]);
for (const raw of raws) {
  const stem = basename(raw, extname(raw));
  const camera = CAMERA_OF[stem];
  const neutralPath = join(work, `${stem}.rgb8`);
  if (!existsSync(neutralPath)) execFileSync(neutralTool, [join(samples, raw), neutralPath, '2048'], { stdio: 'inherit' });
  const neutral = readRgb8(neutralPath);
  const dir = join(library, camera.replace(/\s+/g, '_'));
  mkdirSync(dir, { recursive: true });
  const variants = camera === 'Nikon Z 8' ? 2 : 6;
  for (let k = 0; k < variants; k += 1) {
    const recipe = add(STYLE[camera], JITTER[(k + stem.length) % JITTER.length]);
    const frame = FRAMES[(k + stem.length) % FRAMES.length];
    const name = `${stem}_${k}`;
    linkSync(join(samples, raw), join(dir, `${name}${extname(raw)}`));
    const edited: Img = { ...neutral, data: new Uint8ClampedArray(neutral.data) };
    applyPhotoEdit(edited.data, { exposure: 0, warmth: 0, colour: 0, ...recipe } as PhotoEdit);
    const final = frame ? cropResize(edited, frame, frame.width) : edited;
    const bytes = withSoftware(Buffer.from(jpeg.encode({ ...final, data: Buffer.from(final.data.buffer) }, 92).data), 'Kestrel 3 (style proof)');
    writeFileSync(join(dir, `${name}.jpg`), bytes);
    known.set(name, { recipe, camera, frame: frame ? `${Math.round(frame.w * 100)}% crop → ${frame.width} px` : 'whole, full size', expect: 'fit' });
  }
}
// One black-and-white conversion and one brushed local edit (Nikon lossless), which must be left out.
{
  const stem = 'Nikon_Z8_raw_14_bit_lossless_compression';
  const neutral = readRgb8(join(work, `${stem}.rgb8`));
  const dir = join(library, 'Nikon_Z_8');
  for (const [name, make] of [
    ['bw', (d: Uint8ClampedArray) => applyPhotoEdit(d, { exposure: 0.3, warmth: 0, colour: -2 })],
    ['local', (d: Uint8ClampedArray) => {
      applyPhotoEdit(d, { exposure: 0.3, warmth: 0, colour: 0 });
      for (let y = 0; y < neutral.height; y += 1) for (let x = 0; x < neutral.width * 0.4; x += 1) {
        const i = (y * neutral.width + x) * 4;
        for (let c = 0; c < 3; c += 1) d[i + c] = Math.min(255, d[i + c] * 1.7 + 25);
      }
    }],
  ] as const) {
    const data = new Uint8ClampedArray(neutral.data);
    make(data);
    linkSync(join(samples, `${stem}.NEF`), join(dir, `${stem}_${name}.NEF`));
    writeFileSync(join(dir, `${stem}_${name}.jpg`), withSoftware(Buffer.from(jpeg.encode({ ...neutral, data: Buffer.from(data.buffer) }, 92).data), 'Kestrel 3 (style proof)'));
    known.set(`${stem}_${name}`, { recipe: {}, camera: 'Nikon Z 8', frame: 'whole, full size', expect: name === 'bw' ? 'black-and-white' : 'heavy-local-edits' });
  }
}

const out = join(work, 'out');
rmSync(out, { recursive: true, force: true });
const t0 = Date.now();
execFileSync(cli, ['style', '--in', library, '--out', out], { stdio: 'inherit' });
const rustSeconds = (Date.now() - t0) / 1000;
const file = JSON.parse(readFileSync(join(out, 'style-samples.json'), 'utf8')) as { pairs: unknown[] };
const receipt = JSON.parse(readFileSync(join(out, 'style-receipt.json'), 'utf8'));

/** The desktop tool's pair id (FNV-1a over the lower-cased paths and the RAW's size), so each pair is matched exactly. */
const pairId = (raw: string, jpg: string) => {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from(`style|${raw.toLowerCase()}|${jpg.toLowerCase()}|${statSync(raw).size}`, 'utf8')) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
};
const nameOf = new Map<string, string>();
for (const name of known.keys()) {
  const dir = join(library, known.get(name)!.camera.replace(/\s+/g, '_'));
  const raw = readdirSync(dir).find((f) => f.startsWith(`${name}.`) && !f.endsWith('.jpg'))!;
  nameOf.set(pairId(join(dir, raw), join(dir, `${name}.jpg`)), name);
}
const t1 = Date.now();
const fits = file.pairs.map((p) => parsePairSamples(p)).filter((p) => p !== null).map((p) => ({ s: p!, f: fitPair(p!) }));
const tsSeconds = (Date.now() - t1) / 1000;

/** How different the learnt recipe looks from the known one: RMS difference (8-bit levels) of the two renders of the pair's neutral samples. */
const TO_LINEAR = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
function lookDifference(neutral: number[], a: Partial<PhotoEdit>, b: Partial<PhotoEdit>): number {
  const n = neutral.length / 3;
  const render = (edit: Partial<PhotoEdit>) => {
    const px = new Float32Array(n * 4);
    for (let i = 0; i < n; i += 1) { for (let c = 0; c < 3; c += 1) px[i * 4 + c] = TO_LINEAR(neutral[i * 3 + c]); px[i * 4 + 3] = 1; }
    applyPhotoEditLinear(px, { exposure: 0, warmth: 0, colour: 0, ...edit } as PhotoEdit);
    return px;
  };
  const ra = render(a), rb = render(b);
  let sum = 0;
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) sum += ((ra[i * 4 + c] - rb[i * 4 + c]) * 255) ** 2;
  return Math.sqrt(sum / (n * 3));
}
const looks: number[] = [];
const rows: string[] = [];
const errs: Record<FitKey, number[]> = Object.fromEntries(FIT_KEYS.map((k) => [k, []])) as unknown as Record<FitKey, number[]>;
const cropErr: number[] = [];
for (const { s, f } of fits) {
  const name = nameOf.get(s.id);
  if (!name) throw new Error(`unknown pair ${s.id}`);
  const k = known.get(name)!;
  if (!isFit(f)) {
    rows.push(`| ${name} | ${k.camera} | ${k.frame} | left out: ${f.reason} | expected: ${k.expect} | ${f.reason === k.expect ? 'PASS' : 'FAIL'} |`);
    continue;
  }
  cropErr.push(Math.abs(s.crop.w - (FRAMES.find((fr) => fr && k.frame.startsWith(`${Math.round(fr.w * 100)}%`))?.w ?? 1)));
  let worst = 0;
  const cells = FIT_KEYS.filter((key) => (k.recipe[key] ?? 0) !== 0 || Math.abs(f.recipe[key]) >= 0.05).map((key) => {
    const want = k.recipe[key] ?? 0;
    errs[key].push(f.recipe[key] - want);
    worst = Math.max(worst, Math.abs(f.recipe[key] - want));
    return `${key} ${want.toFixed(2)}→${f.recipe[key].toFixed(2)}`;
  });
  for (const key of FIT_KEYS) if (!((k.recipe[key] ?? 0) !== 0 || Math.abs(f.recipe[key]) >= 0.05)) errs[key].push(f.recipe[key] - (k.recipe[key] ?? 0));
  const look = lookDifference(s.neutral, k.recipe as Partial<PhotoEdit>, f.recipe);
  looks.push(look);
  rows.push(`| ${name} | ${k.camera} | ${k.frame} (found ${Math.round(s.crop.w * 1000) / 10}%, align ${s.alignment}) | ${cells.join(', ')} | ${f.rmse} (neutral ${f.rmseNeutral}) | ${look.toFixed(2)} | ${look <= LOOK_TOLERANCE ? 'PASS' : 'FAIL'} (worst slider ${worst.toFixed(2)}) |`);
}
const cal = aggregate(fits.map((x) => x.f));
const aggRows = cal.cameras.map((c) => {
  const want = STYLE[c.camera] ?? {};
  const cells = FIT_KEYS.filter((k) => (want[k] ?? 0) !== 0 || Math.abs(c.sliders[k].median) >= 0.05).map((k) => `${k} ${(want[k] ?? 0).toFixed(2)}→${c.sliders[k].median.toFixed(2)}`);
  return `| ${c.camera} | ${c.pairs} | ${c.confidence} | ${cells.join(', ')} |`;
});
const abs = (v: number[]) => v.map(Math.abs);
const p95 = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? 0; };
const md = [
  `# Style calibration recovery proof (CC0 RAWs, known Kestrel recipes)`,
  '',
  `Desktop tool (Rust, release): ${rustSeconds.toFixed(1)} s for ${receipt.pairsFound} pairs; TypeScript fit: ${tsSeconds.toFixed(1)} s.`,
  `Receipt: pairs found ${receipt.pairsFound}, in file ${receipt.pairsInFile}, failed ${receipt.failed}, left out ${JSON.stringify(receipt.leftOut)}.`,
  `Calibration: used ${cal.pairsUsed} of ${cal.pairsOffered}; left out ${JSON.stringify(cal.leftOut)}. Crop width error: max ${Math.max(0, ...cropErr).toFixed(4)}.`,
  '',
  '## Per pair (known → recovered, Kestrel slider units)',
  `| Final | Camera | Frame | Sliders | Fit error vs the JPEG (levels RMS) | Look difference, learnt vs known recipe (levels RMS) | Result (look ≤ ${LOOK_TOLERANCE} levels) |`,
  '|---|---|---|---|---|---|---|',
  ...rows,
  '',
  `Look difference over all fitted pairs: median ${[...looks].sort((a, b) => a - b)[Math.floor(looks.length / 2)]?.toFixed(2)}, max ${Math.max(0, ...looks).toFixed(2)} levels RMS.`,
  '',
  '## Per-slider error over all fitted pairs',
  '| Slider | Median abs error | 95th percentile abs error | Max abs error |',
  '|---|---|---|---|',
  ...FIT_KEYS.map((k) => `| ${k} | ${(abs(errs[k]).sort((a, b) => a - b)[Math.floor(errs[k].length / 2)] ?? 0).toFixed(3)} | ${p95(abs(errs[k])).toFixed(3)} | ${Math.max(0, ...abs(errs[k])).toFixed(3)} |`),
  '',
  '## Per camera (the person\'s style → recovered median)',
  '| Camera | Pairs | Confidence | Sliders |',
  '|---|---|---|---|',
  ...aggRows,
].join('\n');
writeFileSync(join(work, 'style-proof.md'), md);
console.log(md);
