#!/usr/bin/env node
// Mac side. Pulls the camera's EMBEDDED JPEG preview out of RAW files (no demosaic: only the preview bytes are read),
// shrinks it to 1,024 px on the long edge, drops its metadata, and writes JPEGs plus a cards.json for Cull cards.
// The RAW files are opened read-only and nothing is ever written next to them.
//
//   node export-previews.mjs <raw-folder> --out <dir> [--count 2000] [--seed 1] [--more 1000] [--jobs N]
//                            [--by folder|ext|none] [--max-edge 1024] [--min-edge 512] [--round 0] [--dry-run]
//
// Needs one picture tool to shrink: `sips` (built into macOS) or ImageMagick (`magick` or `convert`).
import { open, readdir, mkdir, writeFile, readFile, rename, rm, mkdtemp, appendFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { cpus, tmpdir } from 'node:os';
import { join, relative, extname, resolve, sep, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPreview, stripMetadata, jpegInfo } from './lib/preview.js';
import { mulberry32, seedFrom, shuffle } from './lib/rng.js';

export const RAW_EXT = new Set(['.nef', '.nrw', '.cr2', '.cr3', '.crw', '.arw', '.srf', '.sr2', '.dng', '.orf', '.rw2', '.raf', '.pef', '.srw', '.rwl', '.3fr', '.fff', '.iiq', '.erf', '.mef', '.mrw', '.kdc', '.dcr']);

export async function listRaws(root) {
  const out = [];
  async function walk(dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name.startsWith('._')) continue; // hidden files and macOS resource-fork stubs
      const p = join(dir, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile() && RAW_EXT.has(extname(e.name).toLowerCase())) out.push(relative(root, p));
    }
  }
  await walk(root);
  return out.sort();
}

export function stratumOf(rel, by) {
  const ext = extname(rel).toLowerCase();
  if (by === 'none') return 'all';
  if (by === 'ext') return ext;
  const parts = rel.split(sep); parts.pop();
  return `${ext}|${parts.slice(0, 2).join('/')}`;
}

// A deterministic order of ALL the files in which every prefix is spread across the strata (about the square root of each
// stratum's size, so big shoots do not drown small ones). `--count 2000` takes the first 2,000 that work; `--more` carries on.
export function drawOrder(files, { seed = 1, by = 'folder' } = {}) {
  const rand = mulberry32(seedFrom(`export-previews:${seed}`));
  const strata = new Map();
  for (const f of files) { const k = stratumOf(f, by); (strata.get(k) || strata.set(k, []).get(k)).push(f); }
  const keys = [...strata.keys()].sort();
  const lists = new Map(keys.map((k) => [k, shuffle(strata.get(k), rand)]));
  const w = new Map(keys.map((k) => [k, Math.sqrt(strata.get(k).length)]));
  const credit = new Map(keys.map((k) => [k, 0]));
  const out = []; let live = keys.slice();
  while (live.length) {
    const total = live.reduce((s, k) => s + w.get(k), 0);
    let best = live[0];
    for (const k of live) { credit.set(k, credit.get(k) + w.get(k)); if (credit.get(k) > credit.get(best)) best = k; }
    credit.set(best, credit.get(best) - total);
    out.push(lists.get(best).pop());
    if (!lists.get(best).length) live = live.filter((k) => k !== best);
  }
  return out;
}

// ---- picture tools
const run = (cmd, args) => new Promise((resolve_, reject) => execFile(cmd, args, { maxBuffer: 1 << 20 }, (err, stdout, stderr) => (err ? reject(Object.assign(new Error((stderr || err.message).trim().split('\n')[0]), { missing: err.code === 'ENOENT' })) : resolve_(stdout))));
export async function findTool() {
  for (const [cmd, probe, kind] of [['sips', ['--help'], 'sips'], ['magick', ['-version'], 'magick'], ['convert', ['-version'], 'convert']]) {
    try { await run(cmd, probe); return { cmd, kind }; } catch (e) { if (!e.missing && kind === 'sips' && /usage|sips/i.test(e.message)) return { cmd, kind }; }
  }
  return null;
}
// What to do to the pixels so the picture is upright: EXIF orientation 1 to 8.
const STEPS = { 1: [], 2: ['h'], 3: ['r180'], 4: ['v'], 5: ['h', 'r270'], 6: ['r90'], 7: ['h', 'r90'], 8: ['r270'] };
export const orientationSteps = (o) => STEPS[o] || [];

export async function shrink(tool, inPath, outPath, { maxEdge, orientation, quality = 90 }) {
  const steps = orientationSteps(orientation);
  if (tool.kind === 'sips') {
    const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
    for (const s of steps) args.push(...(s === 'h' ? ['-f', 'horizontal'] : s === 'v' ? ['-f', 'vertical'] : ['-r', s.slice(1)]));
    args.push('-Z', String(maxEdge), inPath, '--out', outPath);
    await run(tool.cmd, args);
  } else {
    const args = [inPath];
    for (const s of steps) args.push(...(s === 'h' ? ['-flop'] : s === 'v' ? ['-flip'] : ['-rotate', s.slice(1)]));
    args.push('-resize', `${maxEdge}x${maxEdge}>`, '-quality', String(quality), outPath);
    await run(tool.cmd, args);
  }
}

const sha = (b) => createHash('sha256').update(b).digest('hex');

// One RAW -> one small JPEG. Returns { ok, row } or { ok: false, reason }.
export async function exportOne(root, rel, outDir, tool, { maxEdge, scratch, minEdge = 512 }) {
  let fh;
  try {
    fh = await open(join(root, rel), 'r'); // read-only, always
    const size = (await fh.stat()).size;
    const reader = { size, async read(offset, length) { const len = Math.max(0, Math.min(length, size - offset)); const buf = Buffer.alloc(len); const { bytesRead } = await fh.read(buf, 0, len, offset); return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead); } };
    const p = await extractPreview(reader, { want: maxEdge });
    if (p.error) return { ok: false, reason: p.error };
    // Some cameras (for example Nikon HE/HE* NEFs) embed only a tiny thumbnail. That is not a preview: never pass it off as one.
    if (Math.max(p.width, p.height) < minEdge) return { ok: false, reason: `only a ${Math.max(p.width, p.height)} px thumbnail is embedded (no usable preview)` };
    let bytes;
    const edge = Math.max(p.width, p.height);
    if (edge <= maxEdge && p.orientation === 1) bytes = p.bytes;       // already small and upright: no re-encoding at all
    else {
      const tag = sha(Buffer.from(rel)).slice(0, 12);
      const a = join(scratch, `${tag}-in.jpg`); const b = join(scratch, `${tag}-out.jpg`);
      await writeFile(a, p.bytes);
      try { await shrink(tool, a, b, { maxEdge, orientation: p.orientation }); bytes = new Uint8Array(await readFile(b)); } finally { await rm(a, { force: true }); await rm(b, { force: true }); }
    }
    bytes = stripMetadata(bytes);
    const info = jpegInfo(bytes);
    if (!info || Math.max(info.width, info.height) > maxEdge + 1) return { ok: false, reason: 'the shrunk picture was not the expected size' };
    const id = `i_${sha(bytes).slice(0, 16)}`;
    const image = `${id}.jpg`;
    const tmp = join(outDir, `.${image}.part`);
    await writeFile(tmp, bytes); await rename(tmp, join(outDir, image));
    return { ok: true, row: { item_id: id, image, source: rel, camera: [p.make, p.model].filter(Boolean).join(' ') || 'unknown', captured: p.captured, preview: [p.width, p.height], out: [info.width, info.height], orientation: p.orientation, how: p.how, bytes: bytes.length } };
  } catch (e) { return { ok: false, reason: e.message || String(e) }; } finally { await fh?.close(); }
}

async function readJsonl(path) {
  try { return (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

export function cardsJson(rows, round = 0) {
  return JSON.stringify({ format: 'inflight-swipe-cards/1', round, items: rows.map((r) => ({ item_id: r.item_id, image: r.image, task: 'cull', candidate_id: 'c0', candidate: { kind: 'photo' } })) }, null, 1) + '\n';
}

export async function exportPreviews(root, outDir, opts = {}) {
  const { count = null, more = null, seed = 1, by = 'folder', maxEdge = 1024, minEdge = 512, jobs = Math.max(1, cpus().length), round = 0, dryRun = false, log = () => {}, tool: given = null } = opts;
  const rootReal = await realpath(root); await mkdir(outDir, { recursive: true });
  const outReal = await realpath(outDir);
  if (outReal === rootReal || outReal.startsWith(rootReal + sep)) throw new Error('The output folder is inside the RAW folder. Choose somewhere else: the RAW folder is never written to.');
  const indexPath = join(outDir, 'export-index.jsonl'); const failPath = join(outDir, 'export-failed.jsonl'); const statePath = join(outDir, 'export-state.json');
  const done = await readJsonl(indexPath); const failed = await readJsonl(failPath);
  let state = null; try { state = JSON.parse(await readFile(statePath, 'utf8')); } catch { /* first run */ }
  if (state && (state.seed !== seed || state.by !== by)) throw new Error(`This folder was started with --seed ${state.seed} --by ${state.by}. Use the same, or a new output folder.`);
  const target = more !== null ? done.length + more : count ?? 2000;
  const doneSet = new Set(done.map((r) => r.source)); const failSet = new Set(failed.map((r) => r.source));
  const t0 = Date.now();
  const files = await listRaws(root);
  const order = drawOrder(files, { seed, by });
  log(`Found ${files.length} RAW files. Already exported ${done.length}; target ${target}.`);
  if (dryRun) return { found: files.length, done: done.length, target, wouldExport: Math.max(0, Math.min(target, files.length - failSet.size) - done.length) };
  const tool = given || await findTool();
  if (!tool) throw new Error('No picture tool found to shrink the previews. On a Mac this is built in (sips). Elsewhere install ImageMagick (magick or convert).');
  await writeFile(statePath, JSON.stringify({ format: 'inflight-swipe-export/1', seed, by, maxEdge, started: state?.started || new Date().toISOString() }, null, 1) + '\n');
  const scratch = await mkdtemp(join(tmpdir(), 'swipe-previews-'));
  let next = 0; let okCount = done.length; let inFlight = 0; const fresh = []; const newFailed = [];
  const byCamera = {}; for (const r of done) byCamera[r.camera] = (byCamera[r.camera] || 0) + 1;
  const worker = async () => {
    for (;;) {
      if (okCount + inFlight >= target) return;
      let rel;
      while (next < order.length) { const c = order[next++]; if (!doneSet.has(c) && !failSet.has(c)) { rel = c; break; } }
      if (!rel) return;
      inFlight++;
      const res = await exportOne(root, rel, outDir, tool, { maxEdge, scratch, minEdge });
      inFlight--;
      if (res.ok) { okCount++; fresh.push(res.row); byCamera[res.row.camera] = (byCamera[res.row.camera] || 0) + 1; await appendFile(indexPath, JSON.stringify({ ...res.row }) + '\n'); }
      else { newFailed.push({ source: rel, reason: res.reason }); await appendFile(failPath, JSON.stringify({ source: rel, reason: res.reason }) + '\n'); }
      const n = fresh.length + newFailed.length; if (n % 100 === 0) log(`  ${fresh.length} exported, ${newFailed.length} skipped so far (${(n / ((Date.now() - t0) / 1000)).toFixed(1)}/s)`);
    }
  };
  try { await Promise.all(Array.from({ length: jobs }, worker)); } finally { await rm(scratch, { recursive: true, force: true }); }
  const rows = await readJsonl(indexPath);
  await writeFile(join(outDir, 'cards.json'), cardsJson(rows, round));
  const secs = (Date.now() - t0) / 1000;
  const reasons = {}; for (const f of newFailed) reasons[f.reason] = (reasons[f.reason] || 0) + 1;
  return { found: files.length, exported: fresh.length, skipped: newFailed.length, reasons, total: rows.length, target, byCamera, seconds: secs, perSecond: secs > 0 ? (fresh.length + newFailed.length) / secs : 0, jobs, tool: tool.kind, outDir };
}

export function formatSummary(r) {
  const L = [`Exported ${r.exported} new previews (${r.total} in the folder); skipped ${r.skipped} unreadable.`];
  L.push(`Speed: ${r.perSecond.toFixed(1)} photos per second over ${r.seconds.toFixed(1)} s, ${r.jobs} in parallel (${r.tool}).`);
  if (r.skipped) L.push(`Why files were skipped: ${Object.entries(r.reasons).map(([k, n]) => `${k} (${n})`).join('; ')}`);
  L.push('Per camera (all exported so far):', ...Object.entries(r.byCamera).sort((a, b) => b[1] - a[1]).map(([k, n]) => `  ${String(n).padStart(5)}  ${k}`));
  if (r.total < r.target) L.push(`Only ${r.total} of the ${r.target} asked for could be exported.`);
  L.push(`Written to ${r.outDir}. On the phone, choose Cull, then pick cards.json and all the .jpg files (not the export-*.json files).`);
  return L.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const [, v] = args.splice(i, 2); return v ?? null; };
  const num = (v) => (v === null ? null : Number(v));
  const out = take('--out'); const count = num(take('--count')); const more = num(take('--more')); const seed = num(take('--seed')) ?? 1;
  const jobs = num(take('--jobs')) || undefined; const by = take('--by') || 'folder'; const maxEdge = num(take('--max-edge')) || 1024; const minEdge = num(take('--min-edge')) || 512; const round = num(take('--round')) || 0;
  const dryRun = args.includes('--dry-run'); const root = args.find((a) => !a.startsWith('--'));
  if (!root || !out || !['folder', 'ext', 'none'].includes(by)) { console.error('Usage: node export-previews.mjs <raw-folder> --out <dir> [--count 2000 | --more 1000] [--seed 1] [--by folder|ext|none] [--jobs N] [--max-edge 1024] [--round 0] [--dry-run]'); process.exit(2); }
  try {
    const r = await exportPreviews(resolve(root), resolve(out), { count, more, seed, by, maxEdge, minEdge, jobs, round, dryRun, log: (m) => console.log(m) });
    console.log(dryRun ? JSON.stringify(r) : formatSummary(r));
  } catch (e) { console.error(e.message); process.exit(1); }
}
