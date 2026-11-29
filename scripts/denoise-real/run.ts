/**
 * Real-camera check of InFlight's own denoise core, headless in Node. Reads RAWs only; writes numbers and 100% contact sheets.
 *
 *   npx tsx scripts/denoise-real/run.ts --selection <selection.json> --develop <develop_full16 binary> --out <folder> --work <scratch folder> [--jobs 3] [--only <id>]
 *
 * selection.json (kept OUTSIDE Git, it holds private paths): an array of
 *   { id, camera, iso, shutter, f, path, role: 'burst-a' | 'burst-b' | 'single-high' | 'control-low', group, partner? }
 * where `partner` is the path of the adjacent burst frame for a 'burst-a' entry. Build the binary with
 *   cd crates/kestrel-raw && cargo build --release --example develop_full16
 * Each frame is developed at full size by the app's own pipeline (Nikon HE/HE* included), run through the conventional denoise and the
 * own core (three strengths without the guard, plus 1.0 with it), and measured on 128 px blocks chosen from the unprocessed frame. Outputs:
 *   <out>/results/<id>.json   numbers (no paths, no pixels)
 *   <out>/sheets/<id>.jpg     contact sheet: two 384 px crops at 100%, columns = before | conventional (Auto's luminance) | own 0.25 | own 0.5 | own 1.0 (all three without the guard) | own 1.0 with the guard | own at Auto's strength with the guard
 * Scratch files in <work> are deleted after each frame. `report.ts` turns the results into REPORT.md.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { applyNoiseReduction } from '../../src/core/noiseReduction';
import { DEFAULT_EDIT } from '../../src/core/photoEdits';
import { denoiseBudget, estimateNoiseModelFrom, type NoiseModel } from '../../src/core/ownDenoise';
import { createTilePool } from './pool';
import { GUARD_MIN_DETAIL, GUARD_MIN_WORST_BLOCK, ownDenoiseRgb16, ownDenoiseRgb16Parallel } from '../../src/core/ownDenoiseImage';
import { decodeSrgb16 } from '../../src/core/linearRgb16';
import { BLOCK, blockPixels, chooseBlocks, cropRgb8, readBanding, readBurst, readDetail, readDrift, readNoise, scanBlocks, type Block, type Frame16 } from './metrics';

interface Entry { id: string; camera: string; iso: number; shutter: number; f: number; path: string; role: string; group: string; partner?: string }
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const need = (name: string) => { const v = arg(name); if (!v) { console.error(`missing --${name}`); process.exit(2); } return v; };
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const rssMB = () => Math.round(process.resourceUsage().maxRSS / 1024);

function develop(bin: string, raw: string, scratch: string): { frame: Frame16; ms: number } {
  const t = Date.now();
  const res = spawnSync(bin, [raw, scratch], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (res.status !== 0) throw new Error(`develop failed: ${String(res.stderr).slice(0, 300)}`);
  const b = readFileSync(scratch); rmSync(scratch);
  const width = b.readUInt32LE(0), height = b.readUInt32LE(4);
  const data = new Uint16Array(b.buffer.slice(b.byteOffset + 8, b.byteOffset + b.length));
  return { frame: { width, height, data }, ms: Date.now() - t };
}

function to8(f: Frame16): Uint8ClampedArray {
  const n = f.width * f.height, o = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { o[i * 4] = (f.data[i * 3] + 128) >> 8; o[i * 4 + 1] = (f.data[i * 3 + 1] + 128) >> 8; o[i * 4 + 2] = (f.data[i * 3 + 2] + 128) >> 8; o[i * 4 + 3] = 255; }
  return o;
}
function from8(rgba: Uint8ClampedArray, width: number, height: number): Frame16 {
  const n = width * height, data = new Uint16Array(n * 3);
  for (let i = 0; i < n; i++) { data[i * 3] = rgba[i * 4] * 257; data[i * 3 + 1] = rgba[i * 4 + 1] * 257; data[i * 3 + 2] = rgba[i * 4 + 2] * 257; }
  return { width, height, data };
}

/** What Auto passes for this ISO and lift (naturalAuto.ts): denoiseLuminance 0.2 + 0.1 e + 0.1 log2(iso/1600), clamped 0.2 to 0.8, only from ISO 1600 with a lift. */
const autoLuminance = (iso: number, exposure: number) => iso >= 1600 && exposure > 0 ? Math.min(0.8, Math.max(0.2, Math.round((0.2 + 0.1 * exposure + 0.1 * Math.log2(iso / 1600)) * 10) / 10)) : 0;
/** The own-core strength that value would give: slider / 2, times the ISO and lift budget (noiseReduction.ownDenoiseStrength). */
const autoOwnStrength = (iso: number, exposure: number) => Math.min(1, autoLuminance(iso, exposure) / 2 * denoiseBudget(iso, 0.4 * exposure));

async function frameJob(e: Entry, bin: string, out: string, work: string) {
  const t0 = Date.now();
  const { frame: before, ms: decodeMs } = develop(bin, e.path, join(work, `${e.id}.rgb16`));
  const baseRss = rssMB();
  const blocks = scanBlocks(before), pick = chooseBlocks(blocks);
  const centre = (b: Block, size = 384) => ({ x: Math.max(0, Math.min(before.width - size, b.x + BLOCK / 2 - size / 2)), y: Math.max(0, Math.min(before.height - size, b.y + BLOCK / 2 - size / 2)) });
  const cropAt = [centre(pick.detail[0]), centre(pick.flat.find(b => b.mean > 0.15) ?? pick.flat[0])];
  const crops = new Map<string, Uint8Array[]>();
  const grab = (name: string, f: Frame16) => crops.set(name, cropAt.map(c => cropRgb8(f, c.x, c.y, 384)));
  grab('before', before);

  // Own core first (it gives the blind noise model every metric needs).
  type Run = { name: string; frame: Frame16; ms: number; rss: number; effective: number | null; guarded: boolean | null; note: string | null };
  const runs: Run[] = [];
  let model: NoiseModel | null = null;
  const threads = Number(arg('threads') ?? 0), pool = threads > 1 ? createTilePool(threads) : null;
  const own = async (strength: number, guard: boolean, name?: string): Promise<Run> => {
    const t = Date.now();
    const input = { width: before.width, height: before.height, data: before.data }, o = { strength, guard, iso: e.iso };
    const r = pool ? await ownDenoiseRgb16Parallel(input, { ...o, runner: pool.run, concurrency: threads }) : ownDenoiseRgb16(input, o);
    model = model ?? r.model;
    return { name: name ?? `own-${strength}${guard ? '' : '-unguarded'}`, frame: { width: before.width, height: before.height, data: r.data }, ms: Date.now() - t, rss: rssMB(), effective: r3(r.strength), guarded: r.guarded, note: r.note };
  };
  const conv = (name: string, patch: Record<string, number>): Run => {
    const t = Date.now(), px = to8(before);
    const res = applyNoiseReduction(px, before.width, before.height, { ...DEFAULT_EDIT, ...patch });
    return { name, frame: from8(res, before.width, before.height), ms: Date.now() - t, rss: rssMB(), effective: null, guarded: null, note: null };
  };
  const exposure = 0.5; // a typical Auto lift in edit units (0.2 EV), reported with the budget; the runs below use fixed strengths.
  const lum = autoLuminance(e.iso, exposure);
  const variants: (() => Run | Promise<Run>)[] = [
    () => own(0.5, false),
    () => conv('conventional-auto', { denoiseLuminance: lum || 0.2 }),
    () => conv('conventional-strong', { denoise: 1, denoiseLuminance: 1 }),
    () => own(0.25, false), () => own(1, false), () => own(1, true),
    () => own(Math.max(0.05, autoOwnStrength(e.iso, exposure)), true, 'own-auto'),
  ];
  const results: Record<string, unknown>[] = [];
  let modelBlind: NoiseModel | null = null;
  for (const make of variants) {
    const run = await make();
    if (!modelBlind) {
      modelBlind = model ?? estimateNoiseModelFrom((x, y) => decodeSrgb16(before.data[(y * before.width + x) * 3 + 1]), (x, y) => { const v = before.data[(y * before.width + x) * 3 + 1]; return v === 0 || v === 65535; }, before.width, before.height);
      if (!modelBlind) throw new Error('no noise model');
    }
    const m = modelBlind;
    const noise = readNoise(run.frame, pick.flat, m), detail = readDetail(before, run.frame, pick.detail, m);
    const drift = readDrift(before, run.frame, blocks), band = readBanding(run.frame, pick.flat), band0 = readBanding(before, pick.flat);
    results.push({ variant: run.name, ms: run.ms, peakRssMB: run.rss, effectiveStrength: run.effective, guardReduced: run.guarded, note: run.note, noise, detail, drift,
      banding: { zeroDiffShare: r3(band.zeroDiffShare), zeroDiffBefore: r3(band0.zeroDiffShare), levels: band.levels, levelsBefore: band0.levels },
      guardDetailPass: detail.kept >= GUARD_MIN_DETAIL && detail.worstBlock >= GUARD_MIN_WORST_BLOCK });
    grab(run.name, run.frame);
  }
  await pool?.close();
  const noiseBefore = readNoise(before, pick.flat, modelBlind!);
  // Contact sheet order: before | conventional-auto | own 0.25 | own 0.5 | own 1.
  const order = ['before', 'conventional-auto', 'own-0.25-unguarded', 'own-0.5-unguarded', 'own-1-unguarded', 'own-1', 'own-auto'];
  const gap = 4, S = 384, W = S * 7 + gap * 6, H = S * 2 + gap, img = Buffer.alloc(W * H * 4, 128);
  const placed = [0, 1].map(r => order.map(n => crops.get(n)![r]));
  placed.forEach((row, ry) => row.forEach((c, cx) => { if (!c) return; for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const o = ((ry * (S + gap) + y) * W + cx * (S + gap) + x) * 4; img[o] = c[(y * S + x) * 3]; img[o + 1] = c[(y * S + x) * 3 + 1]; img[o + 2] = c[(y * S + x) * 3 + 2]; img[o + 3] = 255; } }));
  writeFileSync(join(out, 'sheets', `${e.id}.jpg`), jpeg.encode({ data: img, width: W, height: H }, 95).data);

  // Burst agreement (first frame of a pair; the adjacent frame is read for the difference only).
  let burst: unknown = null;
  if (e.role === 'burst-a' && e.partner) {
    const { frame: b } = develop(bin, e.partner, join(work, `${e.id}.partner.rgb16`));
    burst = b.width === before.width && b.height === before.height ? readBurst(before, b, pick.quiet, modelBlind!) : { error: 'size differs' };
  }
  const result = { id: e.id, camera: e.camera, iso: e.iso, shutter: e.shutter, f: e.f, role: e.role, group: e.group, width: before.width, height: before.height,
    model: modelBlind, decodeMs, baseRssMB: baseRss, totalMs: Date.now() - t0,
    auto: { luminance: lum, ownStrengthAtLift0_5: r3(autoOwnStrength(e.iso, 0.5)), ownStrengthAtLift1: r3(autoOwnStrength(e.iso, 1)), budgetAtLift0_5: r3(denoiseBudget(e.iso, 0.2)) },
    flatBlocks: pick.flat.length, detailBlocks: pick.detail.length, noiseBefore, runs: results, burst };
  writeFileSync(join(out, 'results', `${e.id}.json`), JSON.stringify(result, null, 1));
}

async function main() {
  const out = need('out'), work = need('work'), bin = need('develop'), sel: Entry[] = JSON.parse(readFileSync(need('selection'), 'utf8'));
  mkdirSync(join(out, 'results'), { recursive: true }); mkdirSync(join(out, 'sheets'), { recursive: true }); mkdirSync(work, { recursive: true });
  const only = arg('only');
  if (only) { const e = sel.find(s => s.id === only); if (!e) throw new Error('unknown id'); await frameJob(e, bin, out, work); return; }
  const jobs = Number(arg('jobs') ?? 3), queue = sel.filter(s => !existsSync(join(out, 'results', `${s.id}.json`))).sort((a, b) => b.camera.localeCompare(a.camera));
  const failures: string[] = [];
  let running = 0;
  await new Promise<void>(done => {
    const next = () => {
      if (!queue.length && !running) return done();
      while (running < jobs && queue.length) {
        const e = queue.shift()!; running++;
        const p = spawn(process.execPath, [...process.execArgv, process.argv[1], ...process.argv.slice(2).filter((_, i, a) => a[i - 1] !== '--jobs' && a[i] !== '--jobs'), '--only', e.id], { stdio: ['ignore', 'inherit', 'pipe'] });
        let err = ''; p.stderr.on('data', d => { err += d; });
        p.on('close', code => { running--; console.log(`${e.id} ${code === 0 ? 'done' : 'FAILED'}`); if (code !== 0) { failures.push(e.id); writeFileSync(join(out, `failed-${e.id}.txt`), err.slice(-2000)); } next(); });
      }
    };
    next();
  });
  if (failures.length) { console.error('failed:', failures.join(' ')); process.exitCode = 1; }
}
main().catch(e => { console.error(e); process.exit(1); });
