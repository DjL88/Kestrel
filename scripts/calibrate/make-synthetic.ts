/**
 * Synthetic photos for trying the calibration kit without any real photo: bursts of the subject finder's own scenes
 * (scripts/v3/subject-eval.ts) at three focus levels, XMP sidecars with ratings, a dark frame for the auto edit, and
 * the true subject masks.
 *
 *   node --import tsx scripts/calibrate/make-synthetic.ts --out <folder outside the repo>
 *
 * Writes <out>/photos (JPEGs + .xmp sidecars) and <out>/masks (PNG, white = subject). Then:
 *   npm run calibrate -- --folder <out>/photos --masks <out>/masks --out <another folder>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { encodePng } from '../raw-gate/png';
import { makeSubjectScenes } from '../v3/subject-eval';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const i = process.argv.indexOf('--out');
const outArg = i >= 0 ? process.argv[i + 1] : undefined;
if (!outArg) { console.error('Usage: node --import tsx scripts/calibrate/make-synthetic.ts --out <folder outside the repo>'); process.exit(2); }
const OUT = resolve(outArg);
const rel = relative(ROOT, OUT);
if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) { console.error('--out must be outside the repository.'); process.exit(2); }

/** Separable box blur of radius r on RGBA, repeated three times (about a Gaussian). */
function blurRgba(src: Uint8ClampedArray, w: number, h: number, r: number): Uint8ClampedArray {
  if (r <= 0) return src;
  let cur = Float32Array.from(src);
  for (let pass = 0; pass < 3; pass += 1) {
    const tmp = new Float32Array(cur.length), out = new Float32Array(cur.length);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += cur[(y * w + Math.min(w - 1, Math.max(0, x + k))) * 4 + c];
      tmp[(y * w + x) * 4 + c] = s / (2 * r + 1);
    }
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) {
      let s = 0;
      for (let k = -r; k <= r; k += 1) s += tmp[(Math.min(h - 1, Math.max(0, y + k)) * w + x) * 4 + c];
      out[(y * w + x) * 4 + c] = s / (2 * r + 1);
    }
    for (let p = 3; p < out.length; p += 4) out[p] = 255;
    cur = out;
  }
  return Uint8ClampedArray.from(cur);
}

const xmp = (rating: number) => `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:Rating="${rating}"/>
</rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>
`;

const photos = join(OUT, 'photos'), masks = join(OUT, 'masks');
mkdirSync(photos, { recursive: true });
mkdirSync(masks, { recursive: true });
const W = 1536, H = 1024;
const names = ['bird-against-sky', 'aircraft-against-sky', 'sharp-disc-on-bokeh', 'small-bird-in-sky', 'bird-on-sharp-branch', 'noisy-high-iso'];
const scenes = makeSubjectScenes(W, H, 7, names);
let count = 0;
for (const [s, scene] of scenes.entries()) {
  // A burst of three: in focus (5 stars), a little soft (no rating, or 4 stars on even scenes), clearly soft (rejected).
  const frames: { suffix: string; radius: number; rating: number | null; dim?: number }[] = [
    { suffix: 'a', radius: 0, rating: 5 },
    { suffix: 'b', radius: 2, rating: s % 2 === 0 ? 4 : null },
    { suffix: 'c', radius: 6, rating: -1 },
  ];
  // One under-exposed frame per two scenes, for the auto edit's lift.
  if (s % 2 === 1) frames.push({ suffix: 'd', radius: 0, rating: null, dim: 0.35 });
  for (const f of frames) {
    let rgba = blurRgba(scene.rgba, W, H, f.radius);
    if (f.dim) { rgba = Uint8ClampedArray.from(rgba); for (let p = 0; p < rgba.length; p += 4) { rgba[p] *= f.dim; rgba[p + 1] *= f.dim; rgba[p + 2] *= f.dim; } }
    const name = `synth-${String(s + 1).padStart(2, '0')}-${scene.name}-${f.suffix}`;
    writeFileSync(join(photos, `${name}.jpg`), jpeg.encode({ width: W, height: H, data: rgba }, 92).data);
    if (f.rating !== null) writeFileSync(join(photos, `${name}.xmp`), xmp(f.rating));
    const rgb = new Uint8Array(W * H * 3);
    for (let p = 0; p < W * H; p += 1) rgb[p * 3] = rgb[p * 3 + 1] = rgb[p * 3 + 2] = scene.alpha[p] > 0.5 ? 255 : 0;
    writeFileSync(join(masks, `${name}.png`), encodePng(W, H, rgb));
    count += 1;
  }
}
console.log(`wrote ${count} synthetic photos (with XMP ratings) to ${photos} and their masks to ${masks}`);
