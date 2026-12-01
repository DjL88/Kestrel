/**
 * RAW quality gate: does Kestrel's develop, with no edits, match or beat the camera's own JPEG of the same shot?
 *
 *   npm run raw-gate -- --out <folder outside the repo>                 the CC0 Nikon Z8 and Z5 II samples (CI), against baseline.json
 *   npm run raw-gate -- --files D:/DCIM/a.NEF D:/DCIM/b.NEF --out <folder outside the repo>       your own photos
 *
 * Options:
 *   --engine wasm|cargo   wasm (default): the WebAssembly the web app ships (src/assets/wasm/kestrel_raw.wasm).
 *                         cargo: build and run crates/kestrel-raw's develop_full16 example (the desktop's native code,
 *                         and the way to measure a change to the develop before the WASM is rebuilt).
 *   --samples <folder>    where the CC0 samples are (default raw-samples/, from node scripts/fetch-raw-samples.mjs --raw-gate)
 *   --baseline <file>     default scripts/raw-gate/baseline.json (CC0 samples only)
 *   --write-baseline      write today's numbers as the baseline (CC0 samples only, never your own photos)
 *   --crops <n>           how many sharp 100% crops per file (default 8)
 *
 * For each file it takes the largest JPEG the camera embedded, turns it upright, develops the RAW, aligns the two, and
 * measures detail, noise, colour and tone (metrics.ts). Writes to --out: report.json, summary.md and, per file, PNG
 * sheets of 100% crops (camera on the left, Kestrel on the right, both enlarged 2x). The RAW is only read. --out must
 * be outside the repository, so your own photos (and pictures made from them) can never be committed.
 * Exit code: 1 when a CC0 sample regressed against the baseline (or failed), 0 otherwise. Targets are reported, not
 * enforced, until the develop reaches them.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { extractRawPreview, rawOrientation } from '../../src/core/nefPreview';
import { instantiateRawWasm } from '../../src/providers/wasiShim';
import { compare, crop, ncc, orient, thumbnail, type Comparison, type Picture } from './metrics';
import { judge, missedTargets, TARGET, type Baseline, type FileMetrics } from './gate';
import { encodePng, sideBySide } from './png';
import { encodeJpeg } from '../../src/core/jpegEncode';
import { readColourTag, tagSrgbJpegBytes } from '../../src/core/iccEmbed';
import { rgb16ToRgba } from '../../src/core/master16';
import { PARITY_JPEG_QUALITY } from './parity';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_SAMPLES = [
  'Nikon_Z8_high_efficiency_low.NEF', 'Nikon_Z8_raw_high_efficiency_hight.NEF', 'Nikon_Z8_raw_14_bit_lossless_compression.NEF',
  'Nikon_Z5II_high_efficiency_star.NEF', 'Nikon_Z5II_high_efficiency_dx.NEF',
];
const DEFAULT_BASELINE = join(ROOT, 'scripts/raw-gate/baseline.json');

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
/** Every value after --files up to the next --option. */
const filesArg = (() => {
  const i = argv.indexOf('--files');
  if (i < 0) return null;
  const out: string[] = [];
  for (let j = i + 1; j < argv.length && !argv[j].startsWith('--'); j += 1) out.push(argv[j]);
  return out;
})();

function fail(message: string): never { console.error(message); process.exit(2); }

const insideRepo = (path: string) => { const rel = relative(ROOT, resolve(path)); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

const outArg = arg('out') ?? fail('Give an output folder outside the repository: --out <folder>');
if (insideRepo(outArg)) fail(`--out ${outArg} is inside the repository. Choose a folder outside it, so no picture can be committed.`);
const OUT = resolve(outArg);
const engine = (arg('engine') ?? 'wasm') as 'wasm' | 'cargo';
if (engine !== 'wasm' && engine !== 'cargo') fail('--engine is wasm or cargo');
const ownPhotos = filesArg !== null;
if (ownPhotos && !filesArg.length) fail('--files needs at least one RAW file');
if (ownPhotos && flag('write-baseline')) fail('--write-baseline is only for the CC0 samples, never your own photos.');
const samplesDir = resolve(arg('samples') ?? join(ROOT, 'raw-samples'));
const files = ownPhotos ? filesArg.map(f => resolve(f)) : DEFAULT_SAMPLES.map(f => join(samplesDir, f));
const cropCount = Number(arg('crops') ?? 8);

mkdirSync(OUT, { recursive: true });
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const mb = () => Math.round(process.memoryUsage().rss / 1e6);

let wasmModule: WebAssembly.Module | null = null;
let cargoBinary: string | null = null;
let jpegBinary: string | null = null;

/** SHA-256 of the last develop's 16-bit bytes, and of the JPEG InFlight's own encoder makes from it (parity.ts). */
let lastDigests: { developSha256: string; jpegSha256: string; jpegColourTag: string; recoveryEv?: number; recoverySha256?: string } | null = null;
let nativeDevelop16: string | null = null;

async function develop(bytes: Uint8Array, rawPath: string): Promise<Picture> {
  let out: Uint8Array;
  /** The JPEG this engine's own encoder made (WebAssembly kr_encode_jpeg16, or native inflight-jpeg). */
  let engineJpeg: Uint8Array;
  /** This engine's recovery offset and the digest of its recovery develop. */
  let recovery: { ev: number; sha256: string };
  if (engine === 'wasm') {
    wasmModule ??= new WebAssembly.Module(readFileSync(join(ROOT, 'src/assets/wasm/kestrel_raw.wasm')));
    // A fresh instance per file, so the memory of the last develop is let go.
    const raw = await instantiateRawWasm(wasmModule);
    out = raw.develop16(bytes);
    engineJpeg = raw.encodeJpeg16(out, PARITY_JPEG_QUALITY) ?? fail('this WebAssembly has no JPEG encoder (kr_encode_jpeg16): rebuild it');
    // The recovery develop at this engine's own offset (parity.ts compares both with the native ones).
    const ev = raw.recoveryOffset(bytes) ?? fail('this WebAssembly has no recovery develop: rebuild it');
    const recovered = (await instantiateRawWasm(wasmModule)).develop16Recovery(bytes, ev, false) ?? fail('this WebAssembly has no recovery develop: rebuild it');
    recovery = { ev, sha256: createHash('sha256').update(recovered.picture).digest('hex') };
  } else {
    const crate = join(ROOT, 'crates/kestrel-raw');
    if (!cargoBinary) {
      const built = spawnSync('cargo', ['build', '--release', '--example', 'develop_full16', '--bin', 'inflight-jpeg', '--bin', 'inflight-develop16'], { cwd: crate, stdio: 'inherit', shell: process.platform === 'win32' });
      if (built.status !== 0) throw new Error('cargo build --release --example develop_full16 --bin inflight-jpeg failed');
      const jpegExe = process.platform === 'win32' ? 'inflight-jpeg.exe' : 'inflight-jpeg';
      jpegBinary = [join(crate, 'target/release', jpegExe), join(ROOT, 'target/release', jpegExe)].find(existsSync) ?? fail('inflight-jpeg binary not found after the build');
      const developExe = process.platform === 'win32' ? 'inflight-develop16.exe' : 'inflight-develop16';
      nativeDevelop16 = [join(crate, 'target/release', developExe), join(ROOT, 'target/release', developExe)].find(existsSync) ?? fail('inflight-develop16 binary not found after the build');
      const exe = process.platform === 'win32' ? 'develop_full16.exe' : 'develop_full16';
      cargoBinary = [join(crate, 'target/release/examples', exe), join(ROOT, 'target/release/examples', exe)].find(existsSync) ?? fail('develop_full16 binary not found after the build');
    }
    const scratch = join(OUT, `.develop-${process.pid}.rgb16`);
    const run = spawnSync(cargoBinary, [rawPath, scratch], { stdio: ['ignore', 'ignore', 'pipe'], maxBuffer: 1 << 24 });
    if (run.status !== 0) throw new Error(`develop_full16 failed: ${String(run.stderr).slice(0, 400)}`);
    out = readFileSync(scratch);
    rmSync(scratch);
    const encoded = spawnSync(jpegBinary!, [String(PARITY_JPEG_QUALITY)], { input: out, maxBuffer: 1 << 30 });
    if (encoded.status !== 0) throw new Error(`inflight-jpeg failed: ${String(encoded.stderr).slice(0, 400)}`);
    engineJpeg = new Uint8Array(encoded.stdout);
    const offset = spawnSync(nativeDevelop16!, ['--recovery-offset'], { input: bytes, maxBuffer: 1 << 20 });
    if (offset.status !== 0) throw new Error(`inflight-develop16 --recovery-offset failed: ${String(offset.stderr).slice(0, 400)}`);
    const ev = Number(String(offset.stdout).trim());
    const recovered = spawnSync(nativeDevelop16!, ['--recovery-ev', String(ev)], { input: bytes, maxBuffer: 1 << 30 });
    if (recovered.status !== 0) throw new Error(`inflight-develop16 --recovery-ev failed: ${String(recovered.stderr).slice(0, 400)}`);
    recovery = { ev, sha256: createHash('sha256').update(recovered.stdout).digest('hex') };
  }
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const width = view.getUint32(0, true), height = view.getUint32(4, true);
  if (out.byteLength !== 8 + width * height * 6) throw new Error(`develop returned ${out.byteLength} bytes for ${width} x ${height}`);
  const samples = new Uint16Array(width * height * 3);
  new Uint8Array(samples.buffer).set(out.subarray(8));
  // The native and WebAssembly develops must give the same bytes, and their own JPEG encoders the same saved JPEG
  // (parity.ts compares the engines); each engine's JPEG must also be the JavaScript encoder's, byte for byte.
  const jsJpeg = encodeJpeg({ width, height, data: rgb16ToRgba({ width, height, data: samples }) }, PARITY_JPEG_QUALITY);
  if (!Buffer.from(engineJpeg).equals(Buffer.from(jsJpeg))) throw new Error(`the ${engine} JPEG encoder differs from src/core/jpegEncode.ts`);
  // The saved file is the encoder's JPEG with the sRGB tag the app adds on every path (jpegSave.ts, render.ts): its digest
  // and its colour tag are what parity compares, so every engine proves the file it saves says sRGB.
  const saved = tagSrgbJpegBytes(engineJpeg);
  const tag = readColourTag(saved).kind;
  if (tag !== 'icc') throw new Error(`the ${engine} saved JPEG carries no ICC colour tag (${tag})`);
  lastDigests = {
    developSha256: createHash('sha256').update(out).digest('hex'),
    jpegSha256: createHash('sha256').update(saved).digest('hex'),
    jpegColourTag: tag,
    recoveryEv: recovery.ev,
    recoverySha256: recovery.sha256,
  };
  return { width, height, channels: 3, data: samples, max: 65535 };
}

/** The camera's embedded JPEG, decoded, and the RAW's orientation tag. */
async function cameraJpeg(bytes: Uint8Array): Promise<{ picture: Picture; orientation: number | null; jpegBytes: number }> {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  const preview = await extractRawPreview(blob);
  if (!preview) throw new Error('no usable embedded JPEG');
  const jpegBytes = new Uint8Array(await preview.arrayBuffer());
  const decoded = jpeg.decode(jpegBytes, { useTArray: true, formatAsRGBA: false, maxResolutionInMP: 200, maxMemoryUsageInMB: 4096 });
  return { picture: { width: decoded.width, height: decoded.height, channels: 3, data: decoded.data, max: 255 }, orientation: await rawOrientation(blob), jpegBytes: jpegBytes.length };
}

/**
 * Turn the camera's JPEG the way the developed picture is: the RAW's own orientation first, then the other turns whose
 * shape fits, keeping the one whose thumbnail correlates best with the develop.
 */
function upright(camera: Picture, developed: Picture, tag: number | null): { picture: Picture; orientation: number; score: number } {
  const aspect = developed.width / developed.height;
  const candidates = [...new Set([tag ?? 1, 1, 3, 6, 8])].filter(o => {
    const w = o >= 5 ? camera.height : camera.width, h = o >= 5 ? camera.width : camera.height;
    return Math.abs(w / h / aspect - 1) < 0.03;
  });
  let best: { picture: Picture; orientation: number; score: number } | null = null;
  for (const o of candidates) {
    const turned = orient(camera, o);
    const block = Math.max(8, Math.floor(Math.max(turned.width, turned.height) / 256));
    const scale = developed.width / turned.width;
    const c = thumbnail(turned, turned.width, turned.height, block, undefined, 4);
    const d = thumbnail(developed, turned.width, turned.height, block, { scale, offsetX: 0, offsetY: 0 }, 4);
    const score = ncc(c.y, d.y);
    if (!best || score > best.score) best = { picture: turned, orientation: o, score };
  }
  if (!best) throw new Error(`the embedded JPEG (${camera.width} x ${camera.height}) is not the shape of the develop (${developed.width} x ${developed.height})`);
  return best;
}

function writeSheets(dir: string, developed: Picture, camera: Picture, result: Comparison) {
  mkdirSync(dir, { recursive: true });
  result.detail.crops.forEach((c, i) => {
    const cam = crop(camera, c.x, c.y, c.size, c.size);
    const dev = crop(developed, c.x, c.y, c.size, c.size, { scale: result.mapping.scale, offsetX: c.offsetX, offsetY: c.offsetY });
    const sheet = sideBySide([cam, dev], c.size, 2);
    writeFileSync(join(dir, `detail-${String(i + 1).padStart(2, '0')}-x${c.x}-y${c.y}-camera-left-kestrel-right.png`), encodePng(sheet.width, sheet.height, sheet.rgb));
  });
  result.noise.tiles.slice(0, 4).forEach((t, i) => {
    const cam = crop(camera, t.x, t.y, t.size, t.size);
    const dev = crop(developed, t.x, t.y, t.size, t.size, result.mapping);
    const sheet = sideBySide([cam, dev], t.size, 4);
    writeFileSync(join(dir, `flat-${String(i + 1).padStart(2, '0')}-x${t.x}-y${t.y}-camera-left-kestrel-right.png`), encodePng(sheet.width, sheet.height, sheet.rgb));
  });
  // The whole frame, reduced, so the crops can be found.
  const long = 960, step = Math.max(1, Math.ceil(Math.max(camera.width, camera.height) / long));
  const w = Math.floor(camera.width / step), h = Math.floor(camera.height / step);
  const cam = crop({ ...camera }, 0, 0, w, h, { scale: step, offsetX: 0, offsetY: 0 });
  const dev = crop(developed, 0, 0, w, h, { scale: step * result.mapping.scale, offsetX: result.mapping.offsetX, offsetY: result.mapping.offsetY });
  const pad = 8, width = w * 2 + pad, rgb = new Uint8Array(width * h * 3).fill(128);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let k = 0; k < 3; k += 1) {
    rgb[(y * width + x) * 3 + k] = Math.round(Math.min(1, Math.max(0, cam[(y * w + x) * 3 + k])) * 255);
    rgb[(y * width + w + pad + x) * 3 + k] = Math.round(Math.min(1, Math.max(0, dev[(y * w + x) * 3 + k])) * 255);
  }
  writeFileSync(join(dir, 'overview-camera-left-kestrel-right.png'), encodePng(width, h, rgb));
}

interface FileReport { metrics: FileMetrics; facts: Record<string, unknown>; result: Omit<Comparison, 'noise'> & { noise: Omit<Comparison['noise'], 'tiles'> & { tiles: number } } }

async function measure(path: string): Promise<FileReport> {
  const started = Date.now();
  const bytes = new Uint8Array(readFileSync(path));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const name = basename(path);
  const camera0 = await cameraJpeg(bytes);
  const tJpeg = Date.now();
  const developed = await develop(bytes, path);
  const tDevelop = Date.now();
  const turned = upright(camera0.picture, developed, camera0.orientation);
  const result = compare(developed, turned.picture, { crops: cropCount });
  const tMeasure = Date.now();
  writeSheets(join(OUT, name.replace(/[^\w.-]+/g, '_')), developed, turned.picture, result);
  const metrics: FileMetrics = {
    file: name, sha256,
    detailRatio: r3(result.detail.ratio), gradientRatio: r3(result.detail.gradientRatio), noiseRatio: r3(result.noise.ratio),
    dE: r3(result.colour.dE), dL: r3(result.colour.dL), da: r3(result.colour.da), db: r3(result.colour.db),
    chromaRatio: r3(result.colour.chromaRatio), toneMaxDiff: r3(result.tone.maxDiff), contrastRatio: r3(result.tone.contrastRatio),
    flatInTexture: r4(result.detail.flatKestrel), cameraFlatInTexture: r4(result.detail.flatCamera),
  };
  const facts = {
    engine,
    ...(lastDigests ?? {}),
    developed: `${developed.width} x ${developed.height}`,
    camera: `${camera0.picture.width} x ${camera0.picture.height}`,
    cameraJpegBytes: camera0.jpegBytes,
    fullSizeJpeg: Math.max(camera0.picture.width, camera0.picture.height) >= 0.95 * Math.max(developed.width, developed.height),
    orientationTag: camera0.orientation, orientationUsed: turned.orientation,
    alignment: { ...result.mapping, ncc: r3(result.alignment) },
    seconds: { jpeg: (tJpeg - started) / 1000, develop: (tDevelop - tJpeg) / 1000, measure: (tMeasure - tDevelop) / 1000 },
    rssMB: mb(),
  };
  const { tiles, ...noise } = result.noise;
  return { metrics, facts, result: { ...result, noise: { ...noise, tiles: tiles.length } } };
}

const reports: FileReport[] = [];
const failures: string[] = [];
for (const path of files) {
  const label = basename(path);
  if (!existsSync(path)) { failures.push(`${label}: file not found${ownPhotos ? '' : ' (run node scripts/fetch-raw-samples.mjs --raw-gate)'}`); continue; }
  try {
    console.log(`measuring ${label} (${engine}) ...`);
    const report = await measure(path);
    reports.push(report);
    const m = report.metrics;
    console.log(`  detail ${m.detailRatio}  edges ${m.gradientRatio}  noise ${m.noiseRatio}  dE ${m.dE}  dL ${m.dL}  da ${m.da}  db ${m.db}  chroma ${m.chromaRatio}  tone gap ${m.toneMaxDiff}  contrast ${m.contrastRatio}  flat-in-texture ${m.flatInTexture} (camera ${m.cameraFlatInTexture})`);
    console.log(`  ${JSON.stringify(report.facts)}`);
  } catch (error) {
    failures.push(`${label}: ${(error as Error).message}`);
    console.log(`  FAILED: ${(error as Error).message}`);
  }
}

const metrics = reports.map(r => r.metrics);
const lines: string[] = ['# RAW quality gate: Kestrel develop against the camera\'s embedded JPEG', ''];
lines.push(`Engine: ${engine}. Targets: detail ratio ≥ ${TARGET.detailRatio}, edge ratio ≥ ${TARGET.gradientRatio}, noise ratio ≤ ${TARGET.noiseRatio}, colour difference (OKLab ΔE ×100) ≤ ${TARGET.dE}, |ΔL| ≤ ${TARGET.dL}, tone curve gap ≤ ${TARGET.toneMaxDiff}.`, '');
lines.push('| File | Detail | Edges | Noise | ΔE | ΔL | Δa | Δb | Chroma | Tone gap | Contrast | Flat in texture (camera) |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const m of metrics) lines.push(`| ${m.file} | ${m.detailRatio} | ${m.gradientRatio} | ${m.noiseRatio} | ${m.dE} | ${m.dL} | ${m.da} | ${m.db} | ${m.chromaRatio} | ${m.toneMaxDiff} | ${m.contrastRatio} | ${m.flatInTexture} (${m.cameraFlatInTexture}) |`);
lines.push('');

let exitCode = 0;
if (!ownPhotos) {
  const baselinePath = resolve(arg('baseline') ?? DEFAULT_BASELINE);
  if (flag('write-baseline')) {
    if (failures.length) fail(`Not writing a baseline while a sample failed:\n${failures.join('\n')}`);
    const baseline: Baseline = { note: 'Kestrel develop vs the camera\'s embedded JPEG on the CC0 raw.pixls.us Nikon Z8 and Z5 II samples. Regenerate with npm run raw-gate -- --out <folder> --write-baseline after a deliberate improvement.', engine, files: metrics };
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    console.log(`baseline written: ${baselinePath}`);
  } else {
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Baseline;
    const verdict = judge(metrics, baseline);
    verdict.regressions.unshift(...failures);
    lines.push(verdict.regressions.length ? `## FAIL: ${verdict.regressions.length} regression(s) against the baseline` : '## PASS: no regression against the baseline', '');
    for (const r of verdict.regressions) lines.push(`- ${r}`);
    if (verdict.improvements.length) { lines.push('', 'Improvements (raise the baseline with --write-baseline once they are deliberate):'); for (const r of verdict.improvements) lines.push(`- ${r}`); }
    lines.push('', verdict.targetsMissed.length ? `Targets not yet met (reported, not enforced): ${verdict.targetsMissed.length}` : 'Every target met.');
    for (const t of verdict.targetsMissed) lines.push(`- ${t}`);
    if (verdict.regressions.length) exitCode = 1;
  }
} else {
  if (failures.length) { lines.push('Failed:'); for (const f of failures) lines.push(`- ${f}`); }
  const missed = metrics.flatMap(missedTargets);
  lines.push('', missed.length ? 'Targets not yet met:' : 'Every target met.');
  for (const t of missed) lines.push(`- ${t}`);
}

const summary = lines.join('\n');
console.log(`\n${summary}`);
writeFileSync(join(OUT, 'summary.md'), `${summary}\n`);
// Own photos: the report keeps file names only (no folders), and stays in --out.
writeFileSync(join(OUT, 'report.json'), `${JSON.stringify({ engine, ownPhotos, targets: TARGET, failures, files: reports }, null, 2)}\n`);
if (process.env.GITHUB_STEP_SUMMARY && !ownPhotos) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
console.log(`\nwrote ${join(OUT, 'report.json')}, summary.md and crop sheets`);
process.exit(exitCode);
