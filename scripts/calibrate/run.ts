/**
 * InFlight calibration kit: how well does InFlight do on YOUR photos? One command, all on this computer.
 *
 *   npm run calibrate -- --folder <photos> [--masks <folder>] [--out <folder outside the repo>]
 *
 * Options:
 *   --folder <path>     the photos (RAW incl. Nikon HE / HE*, JPEG, PNG; HEIC on a Mac). Read in place, never changed.
 *   --masks <path>      optional: your own subject masks (PNG or JPEG, white = subject), same base name as the photo
 *                       (name.png, name_mask.png or name-mask.png). Gives IoU by subject size.
 *   --out <path>        where the report goes; must be outside the repository and outside --folder. Default:
 *                       <home>/InFlight calibration/<date and time>.
 *   --develop <n|all>   how many photos to develop in full for RAW-vs-camera, mask and auto edit (default 12; the top
 *                       frame of each burst first, then your rated photos). Culling always covers every photo.
 *   --engine wasm|cargo wasm (default): the RAW develop the app ships (src/assets/wasm/kestrel_raw.wasm), same on Mac and
 *                       Windows, no Rust needed. cargo: crates/kestrel-raw's develop_full16 example (the desktop's native
 *                       code; needs Rust; quicker).
 *   --recursive         include sub-folders.
 *   --workers <n>       how many photos to measure at once (default: as many as the app's measure pool, poolSize).
 *
 * Writes into --out: index.html (open it in any browser), report.json, and pictures under photos/. Nothing is sent
 * anywhere: the kit turns off fetch before it starts and uses no network module. File names appear in the report, never
 * folder paths. Exit code 0 when it ran (whatever the verdicts), 2 for a usage error.
 */
import { execSync } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureForCull, scoreCull, type CullMeasures } from '../../src/core/cullSignals';
import { burstExtras, groupShoot, type GroupInput } from '../../src/core/cullGrouping';
import { bestScoreCut, tierFor } from '../../src/core/shootPicks';
import { pairCaptures } from '../../src/core/capturePairs';
import { rgb16ToRgba, shrinkRgb16 } from '../../src/core/master16';
import { source as words } from '../../src/i18n/areas/v3/source';
import { analyseEdit, rawAgainstCamera, type EditResult, type RawResult } from './analyse';
import { cameraJpeg, developRaw, encodeJpeg, findPhotos, pictureToRgb16, shrinkRgba, type Engine, type PhotoFile, type PhotoInfo } from './photos';
import { cullOne, type CullDone, type CullJob } from './cullWorker';
import { poolSize } from '../../src/v3/engine/helpers';
import { renderReport, type DevelopedPhoto, type SheetGroup, type SheetPhoto } from './report';
import { autoVerdicts, chooseToDevelop, cullFacts, cullVerdicts, maskBuckets, maskVerdicts, ratingAgreement, rawVerdicts, readVerdict, type AutoRow, type CullRow, type MaskRow, type RawRow, type Tier } from './stats';

// Offline by construction: any attempt to fetch fails loudly instead of reaching the network.
globalThis.fetch = (() => { throw new Error('The calibration kit never uses the network.'); }) as typeof fetch;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const MEASURE_EDGE = 512; // measureWorker.ts
const THUMB_EDGE = 320;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes(`--${name}`);
function usage(message: string): never {
  console.error(`${message}\n\nUsage: npm run calibrate -- --folder <photos> [--masks <folder>] [--out <folder outside the repo>] [--develop 12|all] [--engine wasm|cargo] [--recursive] [--workers n]`);
  process.exit(2);
}
const inside = (child: string, parent: string) => { const rel = relative(resolve(parent), resolve(child)); return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)); };

const folderArg = arg('folder') ?? usage('Give the photo folder: --folder <path>');
const FOLDER = resolve(folderArg);
if (!existsSync(FOLDER)) usage(`--folder ${folderArg} does not exist.`);
const MASKS = arg('masks') ? resolve(arg('masks')!) : null;
if (MASKS && !existsSync(MASKS)) usage(`--masks ${arg('masks')} does not exist.`);
const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
const OUT = resolve(arg('out') ?? join(homedir(), 'InFlight calibration', stamp));
if (inside(OUT, ROOT)) usage(`--out ${OUT} is inside the InFlight repository. Choose a folder outside it, so nothing made from your photos can be committed.`);
if (inside(OUT, FOLDER)) usage(`--out ${OUT} is inside the photo folder. Choose a folder elsewhere, so the kit never writes beside your originals.`);
const engine = (arg('engine') ?? 'wasm') as Engine;
if (engine !== 'wasm' && engine !== 'cargo') usage('--engine is wasm or cargo');
const developArg = arg('develop') ?? '12';
const DEVELOP = developArg === 'all' ? Infinity : Number(developArg);
if (!(DEVELOP >= 0)) usage('--develop is a number or all');
const RECURSIVE = flag('recursive');
const workersArg = arg('workers');
const WORKERS = workersArg === undefined ? poolSize(availableParallelism()) : Math.floor(Number(workersArg));
if (!(WORKERS >= 1)) usage('--workers is a number, 1 or more');

/** Every job through `workers` worker threads (1: in this thread), results in job order. */
async function cullAll(all: CullJob[], workers: number, onDone: () => void): Promise<CullDone[]> {
  const out: CullDone[] = new Array(all.length);
  if (workers <= 1 || all.length <= 1) {
    for (const job of all) { out[job.index] = await cullOne(job); onDone(); }
    return out;
  }
  let next = 0;
  const pool = Array.from({ length: Math.min(workers, all.length) }, () => new Worker(new URL('./cullWorker.ts', import.meta.url)));
  try {
    await Promise.all(pool.map((worker) => new Promise<void>((resolve, reject) => {
      const feed = () => { if (next < all.length) worker.postMessage(all[next++]); else resolve(); };
      worker.on('message', (done: CullDone) => { out[done.index] = done; onDone(); feed(); });
      worker.on('error', reject);
      feed();
    })));
  } finally {
    await Promise.all(pool.map((worker) => worker.terminate()));
  }
  return out;
}

mkdirSync(join(OUT, 'photos'), { recursive: true });
const SCRATCH = join(OUT, '.scratch');

const commit = (() => { try { return execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'unknown'; } })();
const plain = (key: string) => (words as Record<string, string>)[key] ?? key;
const slug = (name: string, i: number) => `${String(i + 1).padStart(4, '0')}-${name.replace(/[^\w.-]+/g, '_')}`;

// ---------------------------------------------------------------- 1. find and measure every photo (culling)

interface Item {
  photo: PhotoFile; order: number; slug: string; info: PhotoInfo | null;
  measures: (CullMeasures & { score: number; reasons: string[] }) | null; thumb: string | null; problem: string | null; skipped: boolean; measuredFrom?: string;
  groupId: string; groupRank: number; groupSize: number; scene: number; tier: Tier | null;
}

const started = Date.now();
const { photos, ignored } = findPhotos(FOLDER, RECURSIVE, (p) => inside(p, OUT));
console.log(`InFlight calibration: ${photos.length} photos in ${basename(FOLDER)}${ignored ? ` (${ignored} other files ignored)` : ''}; report in ${OUT}`);
if (!photos.length) console.log('No photos found (RAW, JPEG, PNG or HEIC).');

// Measured in a pool of workers, as the app does (src/v3/engine/measureWorker.ts, poolSize): the same per-photo work,
// several photos at once. Each worker reads, measures and scores one photo and writes its thumbnail.
const items: Item[] = photos.map((photo, i) => ({ photo, order: i, slug: slug(photo.name, i), info: null, measures: null, thumb: null, problem: null, skipped: false, groupId: `solo-${i}`, groupRank: 0, groupSize: 1, scene: 0, tier: null }));
const jobs: CullJob[] = items.map((it) => ({ index: it.order, photo: it.photo, slug: it.slug, out: OUT, scratch: SCRATCH, measureEdge: MEASURE_EDGE, thumbEdge: THUMB_EDGE }));
let finished = 0;
const results = await cullAll(jobs, WORKERS, () => {
  finished += 1;
  if (finished % 25 === 0 || finished === jobs.length) console.log(`  measured ${finished} of ${jobs.length} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
});
for (const done of results) {
  const item = items[done.index];
  Object.assign(item, { info: done.info, measures: done.measures, thumb: done.thumb, problem: done.problem });
  if (done.measures) item.measuredFrom = done.from ?? undefined;
  if (!done.needsDevelop || !item.info) { if (!done.measures && item.photo.kind === 'heic') item.skipped = true; continue; }
  // As the app does (engine.ts): a RAW with no preview inside is measured from a picture developed from its sensor data.
  try {
    console.log(`  ${item.photo.name}: no embedded preview, measuring a develop instead (slow) ...`);
    const small = shrinkRgb16(await developRaw(item.photo.path, engine, ROOT, SCRATCH), MEASURE_EDGE);
    const px = { width: small.width, height: small.height, data: rgb16ToRgba(small) };
    const m = measureForCull(px.data, px.width, px.height, item.info.focusBox);
    const { score, reasons } = scoreCull(m, item.info.iso, { raw: true });
    item.measures = { ...m, score, reasons };
    item.problem = null;
    item.measuredFrom = 'a develop of the sensor data (no preview inside)';
    mkdirSync(join(OUT, 'photos', item.slug), { recursive: true });
    writeFileSync(join(OUT, 'photos', item.slug, 'thumb.jpg'), encodeJpeg(shrinkRgba(px, THUMB_EDGE), 82));
    item.thumb = `photos/${item.slug}/thumb.jpg`;
  } catch (error) {
    item.problem = (error as Error).message;
  }
}
const measuredSeconds = (Date.now() - started) / 1000;

// The app's grouping and tiers (engine.ts regroup), from the measures and camera body alone: your ratings and decisions
// are not fed in (the app would put a rated frame first in its burst), so the comparison with them is fair.
// A RAW + JPEG pair is one shot (as engine.ts): the RAW is grouped and tiered, its camera JPEG sits beside it untiered.
const pairs = pairCaptures(items.filter((it) => !it.problem).map((it) => ({
  id: it.slug, name: it.photo.name, folder: dirname(it.photo.path), ...(it.info?.takenAt !== undefined ? { takenAt: it.info.takenAt } : {}),
})));
const measured = items.filter((it) => it.measures && !pairs.has(it.slug));
const inputs: GroupInput[] = measured.map((it) => ({
  id: it.slug, order: it.order, ...(it.info?.takenAt !== undefined ? { takenAt: it.info.takenAt } : {}),
  // The camera body, as the app passes it (measureWorker's exif.model is this label), so two bodies never share a burst.
  ...(it.info?.camera ? { camera: it.info.camera } : {}),
  dhash: it.measures!.dhash, meanLab: it.measures!.meanLab, score: it.measures!.score,
  ...burstExtras(it.measures!),
}));
const places = groupShoot(inputs);
const bestCut = bestScoreCut(inputs.filter((input) => places.get(input.id)?.measuredRank === 0).map((input) => input.score), inputs.length);
for (const it of measured) {
  const place = places.get(it.slug) ?? { groupId: it.slug, groupRank: 0, groupSize: 1, scene: 0, measuredRank: 0 };
  Object.assign(it, { groupId: place.groupId, groupRank: place.groupRank, groupSize: place.groupSize, scene: place.scene }, { tier: tierFor(it.measures!.score, place.measuredRank, bestCut) });
}
for (const it of items) {
  const raw = pairs.get(it.slug);
  const place = raw ? places.get(raw) : undefined;
  if (!raw) continue;
  if (place) Object.assign(it, { groupId: place.groupId, groupRank: place.groupRank, groupSize: place.groupSize, scene: place.scene });
  it.tier = null;
  it.measuredFrom = 'paired with its RAW: one shot, culled as the RAW';
}

// ---------------------------------------------------------------- 2. develop a chosen few in full

const maskFor = (name: string): string | null => {
  if (!MASKS) return null;
  const stem = basename(name, extname(name));
  for (const n of [stem, `${stem}_mask`, `${stem}-mask`, `${stem}.mask`]) for (const ext of ['.png', '.PNG', '.jpg', '.jpeg', '.JPG']) {
    const p = join(MASKS, n + ext);
    if (existsSync(p)) return p;
  }
  return null;
};

const chosen = chooseToDevelop(measured.map((it) => ({ name: it.slug, groupRank: it.groupRank, order: it.order, rated: !!it.info && (it.info.rejected || (it.info.rating ?? 0) > 0) || !!maskFor(it.photo.name), it })), DEVELOP).map((c) => c.it);
const developed: DevelopedPhoto[] = [];
const rawRows: RawRow[] = [];
const maskRows: MaskRow[] = [];
const autoRows: AutoRow[] = [];
const timings: { name: string; develop: number; total: number }[] = [];

for (const [k, it] of chosen.entries()) {
  const t0 = Date.now();
  const dir = join(OUT, 'photos', it.slug), rel = `photos/${it.slug}`;
  mkdirSync(dir, { recursive: true });
  console.log(`developing ${k + 1} of ${chosen.length}: ${it.photo.name} (${it.photo.kind}${it.photo.kind === 'raw' ? `, ${engine}` : ''}) ...`);
  const entry: DevelopedPhoto = { name: it.photo.name, anchor: it.slug, kind: it.photo.kind.toUpperCase(), seconds: 0, problem: null, raw: null, edit: null };
  try {
    const full = it.photo.kind === 'raw' ? await developRaw(it.photo.path, engine, ROOT, SCRATCH) : await pictureToRgb16(it.photo, SCRATCH);
    const tDev = Date.now();
    let detailAt: { x: number; y: number } | null = null;
    if (it.photo.kind === 'raw') {
      const camera = await cameraJpeg(it.photo.path);
      if (!camera) entry.raw = { problem: 'the RAW has no embedded camera JPEG the kit could read' };
      else {
        const raw = rawAgainstCamera(it.photo.name, full, camera, dir, rel);
        entry.raw = raw;
        if (!('problem' in raw)) {
          const r: RawResult = raw;
          rawRows.push(r.row);
          detailAt = r.detailAt;
          console.log(`  RAW vs camera: detail ${r.row.detailRatio}, edges ${r.row.gradientRatio}, noise ${r.row.noiseRatio}, ΔE ${r.row.dE}, ΔL ${r.row.dL}, tone gap ${r.row.toneMaxDiff}`);
        } else console.log(`  RAW vs camera: not measured (${raw.problem})`);
      }
    }
    const maskPath = maskFor(it.photo.name);
    const edit: EditResult = await analyseEdit(it.photo.name, full, {
      iso: it.info?.iso, focusBox: it.info?.focusBox ?? null, maskBytes: maskPath ? new Uint8Array(readFileSync(maskPath)) : null, detailAt, dir, rel,
    });
    entry.edit = edit;
    if (edit.mask) maskRows.push(edit.mask);
    autoRows.push(edit.auto);
    console.log(`  subject: ${edit.subject ? `${edit.subject.method}, ${edit.subject.confidence}` : 'none'}${edit.mask ? `, IoU ${edit.mask.iou}` : ''}; auto edit: ${edit.auto.verdict}`);
    timings.push({ name: it.photo.name, develop: (tDev - t0) / 1000, total: (Date.now() - t0) / 1000 });
  } catch (error) {
    entry.problem = (error as Error).message;
    console.log(`  FAILED: ${entry.problem}`);
  }
  entry.seconds = (Date.now() - t0) / 1000;
  developed.push(entry);
}
rmSync(SCRATCH, { recursive: true, force: true });

// ---------------------------------------------------------------- 3. verdicts and the report

const cullRows: CullRow[] = items.map((it) => ({ name: it.photo.name, tier: it.tier, rating: it.info?.rating ?? null, rejected: it.info?.rejected ?? false, groupId: it.groupId, groupRank: it.groupRank }));
const agreement = ratingAgreement(cullRows);
const failedToRead = items.filter((it) => !it.measures && !it.skipped).map((it) => ({ name: it.photo.name, problem: it.problem ?? 'unknown' }));
const skipped = items.filter((it) => it.skipped).map((it) => ({ name: it.photo.name, problem: it.problem ?? 'skipped' }));
const developFailures = developed.filter((d) => d.problem);
const summary = [
  readVerdict(items.length, failedToRead, skipped),
  ...cullVerdicts(agreement),
  ...rawVerdicts(rawRows),
  ...maskVerdicts(maskRows, !!MASKS),
  ...autoVerdicts(autoRows),
];
if (developFailures.length) summary.push({ area: 'Develop', check: 'Every chosen photo developed', verdict: 'FAIL', detail: developFailures.map((d) => `${d.name}: ${d.problem}`).join('; ') });

const developedSlugs = new Set(chosen.map((c) => c.slug));
const groupsById = new Map<string, Item[]>();
for (const it of items) groupsById.set(it.groupId, [...(groupsById.get(it.groupId) ?? []), it]);
const groups: SheetGroup[] = [...groupsById.values()]
  .map((members) => members.sort((a, b) => a.groupRank - b.groupRank || a.order - b.order))
  .sort((a, b) => a[0].scene - b[0].scene || Math.min(...a.map((m) => m.order)) - Math.min(...b.map((m) => m.order)))
  .map((members) => ({
    groupId: members[0].groupId, scene: members[0].scene,
    members: members.map((it): SheetPhoto => ({
      name: it.photo.name, thumb: it.thumb, tier: it.tier, score: it.measures ? Math.round(it.measures.score) : null,
      rating: it.info?.rating ?? null, rejected: it.info?.rejected ?? false, reasons: (it.measures?.reasons ?? []).map(plain),
      groupRank: it.groupRank, groupSize: it.groupSize, problem: it.problem, developed: developedSlugs.has(it.slug), anchor: it.slug, from: it.measuredFrom ?? null,
    })),
  }));

const settings = [
  `Folder read: ${basename(FOLDER)}${RECURSIVE ? ' and its sub-folders' : ''}${MASKS ? `; masks from ${basename(MASKS)}` : ''}.`,
  `Culling: every photo, measured on its embedded preview (RAW) or the picture itself, at ${MEASURE_EDGE} px, by src/core/cullSignals.ts; grouped by src/core/cullGrouping.ts; tiered by src/core/shootPicks.ts. Your ratings were not given to InFlight (in the app, a photo you rated or kept is put first in its burst; here the order comes from the pictures alone, so the comparison is fair).`,
  `Developed in full: ${chosen.length} of ${measured.length} (${developArg === 'all' ? 'all' : `--develop ${developArg}`}), the top frame of each burst first, then rated photos.`,
  `Subject and auto edit: src/core/classicalSubject.ts and src/core/autoDevelop.ts on a ${1024} px copy of a ${2560} px working copy, strength 1, as the V3 edit worker does; the after is rendered at full size by src/core/master16.ts.`,
  `RAW against camera JPEG: scripts/raw-gate/metrics.ts (detail and edges on the 8 sharpest 100 % crops; noise on flat tiles; colour and tone over the frame in OKLab).`,
  `Time: ${((Date.now() - started) / 1000).toFixed(0)} s in all (culling ${measuredSeconds.toFixed(0)} s with ${WORKERS} worker${WORKERS === 1 ? '' : 's'})${timings.length ? `; develop ${(timings.reduce((s, t) => s + t.develop, 0) / timings.length).toFixed(0)} s per photo on average` : ''}; memory high-water ${Math.round(process.memoryUsage().rss / 1e6)} MB.`,
];
const notes = [
  'The kit resizes previews by an area average where the browser uses its own high-quality resize, so a culling score here can differ from the app\'s by a point or so.',
  'HEIC is read on a Mac only (through macOS sips); on Windows it is listed as skipped.',
  'Mask and auto-edit targets are this kit\'s provisional ones (scripts/calibrate/stats.ts); the RAW targets are the RAW quality gate\'s (scripts/raw-gate/gate.ts).',
];

const data = {
  title: 'InFlight on your photos: calibration report', createdAt: new Date().toLocaleString('en-GB'), folderLabel: basename(FOLDER),
  engine: engine === 'wasm' ? 'WebAssembly (the app\'s own, src/assets/wasm/kestrel_raw.wasm)' : 'native Rust (crates/kestrel-raw develop_full16)',
  commit, platform: `${process.platform} ${process.arch}`, node: process.version,
  counts: { found: items.length, measured: measured.length, developed: developed.filter((d) => !d.problem).length, ignored },
  settings, summary, groups, developed, maskBuckets: MASKS ? maskBuckets(maskRows) : null, notes, facts: cullFacts(agreement),
};
writeFileSync(join(OUT, 'index.html'), renderReport(data));
// report.json: numbers only, file names (no folders) and a short hash of each name, so runs can be compared.
writeFileSync(join(OUT, 'report.json'), `${JSON.stringify({
  commit, engine, createdAt: new Date().toISOString(), summary, agreement,
  photos: items.map((it) => ({ name: it.photo.name, nameHash: createHash('sha256').update(it.photo.name).digest('hex').slice(0, 12), kind: it.photo.kind, tier: it.tier, score: it.measures?.score ?? null, groupId: it.groupId, groupRank: it.groupRank, scene: it.scene, rating: it.info?.rating ?? null, rejected: it.info?.rejected ?? false, problem: it.problem, measuredFrom: it.measuredFrom ?? null })),
  raw: rawRows, masks: maskRows, auto: autoRows, timings,
}, null, 2)}\n`);

console.log('\nSummary');
for (const r of summary) console.log(`  ${r.verdict.padEnd(7)} ${r.area}: ${r.check}. ${r.detail}`);
console.log(`\nOpen ${join(OUT, 'index.html')} in a browser.`);
