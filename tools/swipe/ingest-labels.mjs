#!/usr/bin/env node
// Mac side. Reads every InFlight Swipe export (*.jsonl) in a folder, merges and de-duplicates them, reports counts per
// verdict and condition and how consistent the answers were, and (with --photos) matches answered photos to local files
// to write a training manifest. It only ever READS photos; it never changes, moves or writes next to them.
//
//   node ingest-labels.mjs <folder> [--photos <root>] [--owner <name>] [--out <dir>] [--no-write] [--json]
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, relative, extname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseExport } from './lib/exchange.js';
import { mergeRecords, consistency, countsByVerdict } from './lib/records.js';
import { primaryCondition } from './lib/colour.js';
import { readExif, readSize } from './lib/exif.js';
import { reviewerReport, labelSets, progressLines, heldOutAgreement } from './lib/stats.js';

const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.heic', '.heif']);

export async function readExports(folder) {
  const names = (await readdir(folder)).filter((n) => n.endsWith('.jsonl') && !n.startsWith('.')).sort();
  const files = []; const lists = []; let bad = 0; let ignored = 0;
  for (const name of names) {
    const { header, records, bad: b } = parseExport(await readFile(join(folder, name), 'utf8'));
    if (!header && !records.length) { ignored++; continue; }
    bad += b; lists.push(records); files.push({ name, records: records.length });
  }
  return { files, lists, bad, ignored };
}

// Per condition (the biggest change a variant made): how it was shown and what was said about it.
export function conditionTable(effective) {
  const table = {};
  const row = (mode, cond) => ((table[mode] ||= {})[cond] ||= { shown: 0, picked: 0, verdicts: {} });
  for (const r of effective) {
    if (r.reshowOf) continue; // the repeat is only for consistency
    if (r.mode === 'judge') {
      const v = r.variants?.[0]; if (!v) continue;
      const t = row('judge', primaryCondition(v.params)); t.shown++;
      const name = r.verdict === 'cast' ? `cast:${(r.tags || []).join('+')}` : r.verdict;
      t.verdicts[name] = (t.verdicts[name] || 0) + 1;
    } else {
      for (const v of r.variants || []) {
        const t = row(r.mode, primaryCondition(v.params)); t.shown++;
        if (r.verdict === 'pick' && r.picked === v.key) t.picked++;
      }
    }
  }
  return table;
}

// For crop and mask cards: how each candidate source (a label the person never sees) fared.
export function sourceTable(effective) {
  const out = {};
  for (const r of effective) {
    if (r.reshowOf || !r.candidate?.source) continue;
    const row = ((out[r.task || r.mode] ||= {})[r.candidate.source] ||= { shown: 0, verdicts: {} });
    row.shown++; row.verdicts[r.verdict] = (row.verdicts[r.verdict] || 0) + 1;
  }
  return out;
}

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (PHOTO_EXT.has(extname(e.name).toLowerCase())) yield p;
  }
}

export async function indexPhotos(root) {
  const bySrc = new Map(); const byDate = new Map(); let count = 0;
  for await (const path of walk(root)) {
    count++;
    const buf = await readFile(path);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const rel = relative(root, path);
    bySrc.set(createHash('sha256').update(buf).digest('hex'), rel);
    const exif = readExif(bytes);
    if (!exif.captured) continue;
    const { width, height } = readSize(bytes, exif.orientation);
    const k = `${exif.captured}|${width}x${height}`;
    (byDate.get(k) || byDate.set(k, []).get(k)).push(rel);
  }
  return { bySrc, byDate, count };
}

export function matchItems(effective, index) {
  const items = new Map();
  for (const r of effective) {
    const it = items.get(r.itemId) || { itemId: r.itemId, srcHash: r.srcHash, captured: r.captured, width: r.width, height: r.height, labels: [] };
    it.labels.push({ id: r.id, mode: r.mode, verdict: r.verdict, picked: r.picked, tags: r.tags, variants: r.variants, ms: r.ms, ts: r.ts, reshow: !!r.reshowOf });
    items.set(r.itemId, it);
  }
  const matched = []; const ambiguous = []; const unmatched = [];
  for (const it of items.values()) {
    if (index.bySrc.has(it.srcHash)) { matched.push({ ...it, path: index.bySrc.get(it.srcHash), matchedBy: 'file hash' }); continue; }
    const found = it.captured ? index.byDate.get(`${it.captured}|${it.width}x${it.height}`) : null;
    if (found?.length === 1) matched.push({ ...it, path: found[0], matchedBy: 'capture time and size' });
    else if (found?.length > 1) ambiguous.push({ itemId: it.itemId, candidates: found.length });
    else unmatched.push(it.itemId);
  }
  return { matched, ambiguous, unmatched, items: items.size };
}

const pct = (x) => (x === null ? 'n/a' : `${(x * 100).toFixed(1)}%`);

export function formatReport(rep) {
  const L = [];
  L.push(`Exports read: ${rep.files.length} (${rep.files.map((f) => `${f.name}: ${f.records}`).join(', ') || 'none'})`);
  if (rep.ignored) L.push(`Files ignored (not InFlight Swipe exports): ${rep.ignored}`);
  if (rep.bad) L.push(`Lines that could not be read: ${rep.bad}`);
  L.push(`Records read ${rep.recordsRead}; after merging and removing duplicates and undone answers: ${rep.verdicts}`);
  L.push(`Duplicates removed: ${rep.duplicates}`);
  L.push('', 'Verdicts per mode:');
  for (const [mode, vs] of Object.entries(rep.byMode)) L.push(`  ${mode}: ${Object.entries(vs).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  L.push('', 'Per condition (the biggest change a version made; "original" is untouched):');
  for (const [mode, rows] of Object.entries(rep.conditions)) {
    L.push(`  ${mode}:`);
    for (const [cond, t] of Object.entries(rows).sort()) {
      const extra = mode === 'judge' ? Object.entries(t.verdicts).map(([k, n]) => `${k} ${n}`).join(', ') : `picked ${t.picked} (${pct(t.shown ? t.picked / t.shown : null)})`;
      L.push(`    ${cond.padEnd(16)} shown ${String(t.shown).padStart(4)}  ${extra}`);
    }
  }
  for (const [task, rows] of Object.entries(rep.sources || {})) {
    L.push('', `Per candidate source (${task}; hidden from the judge):`);
    for (const [src, t] of Object.entries(rows).sort()) L.push(`    ${src.padEnd(16)} shown ${String(t.shown).padStart(4)}  ${Object.entries(t.verdicts).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  }
  const ppl = rep.people;
  if (ppl && Object.keys(ppl.reviewers).length) {
    L.push('', 'Reviewers:');
    for (const [name, x] of Object.entries(ppl.reviewers).sort()) L.push(`  ${name.padEnd(14)} ${String(x.answers).padStart(5)} answers (${x.skips} skipped), about ${x.minutes} min; ${Object.entries(x.byTask).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    for (const p of ppl.pairwise) L.push(`  ${p.a} and ${p.b}: ${p.n} shared cards, agree ${pct(p.agreement)}, Cohen's kappa ${p.kappa === null ? 'n/a' : p.kappa.toFixed(2)}${p.n < 20 ? ' (too few shared cards to trust)' : ''}`);
    if (ppl.disagreements.length) { L.push(`  Disagreements: ${ppl.disagreements.length} (listed in disagreements.jsonl; first five:)`); for (const d of ppl.disagreements.slice(0, 5)) L.push(`    ${d.card}: ${d.reviewers.map((n) => `${n} ${d[n]}`).join(' / ')}`); }
  }
  if (rep.progress?.length) { L.push('', 'Progress on held-out cards (never trained on):'); for (const l of rep.progress) L.push(`  ${l}`); }
  const c = rep.consistency;
  L.push('', `Consistency (photos shown again later, answers other than skip): ${c.comparable} comparable of ${c.pairs} repeats`);
  L.push(`  Same answer: ${pct(c.rate)}${c.judgeSameSideRate !== null ? `; judge answers on the same side (good vs not good): ${pct(c.judgeSameSideRate)}` : ''}`);
  if (c.comparable < 20) L.push('  (Fewer than 20 repeats: treat this as a rough hint, not a measurement.)');
  if (rep.labels) L.push('', `Label sets written to ${rep.labels.dir}: consensus ${rep.labels.consensus} (unresolved ${rep.labels.unresolved}), held-out ${rep.labels.holdout} (never for training)${rep.labels.owner !== null ? `, owner-only ${rep.labels.owner}` : ''}, per reviewer ${Object.entries(rep.labels.reviewers).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
  if (rep.match) {
    const m = rep.match;
    L.push('', `Photos folder: ${m.photosIndexed} photos indexed (read only). Answered photos: ${m.items}`);
    L.push(`  Matched ${m.matched} (file hash ${m.byHash}, capture time and size ${m.items === 0 ? 0 : m.matched - m.byHash}); ambiguous ${m.ambiguous}; not found ${m.unmatched}`);
    if (m.manifest) L.push(`  Training manifest: ${m.manifest}`);
  }
  return L.join('\n');
}

export async function ingest(folder, { photos = null, out = null, write = true, owner = null } = {}) {
  const { files, lists, bad, ignored } = await readExports(folder);
  const recordsRead = lists.reduce((n, l) => n + l.filter((r) => r.type === 'verdict').length, 0);
  const effective = mergeRecords(...lists);
  const rep = {
    files, bad, ignored, recordsRead, verdicts: effective.length,
    duplicates: recordsRead - new Set(lists.flat().filter((r) => r.type === 'verdict').map((r) => r.id)).size,
    byMode: countsByVerdict(effective), conditions: conditionTable(effective), sources: sourceTable(effective), people: reviewerReport(effective), progress: progressLines(effective), heldOut: heldOutAgreement(effective), consistency: consistency(effective), match: null,
  };
  const outDir = out || join(folder, 'ingested');
  let manifestLines = null;
  if (photos) {
    const index = await indexPhotos(photos);
    const res = matchItems(effective, index);
    rep.match = { photosIndexed: index.count, items: res.items, matched: res.matched.length, byHash: res.matched.filter((m) => m.matchedBy === 'file hash').length, ambiguous: res.ambiguous.length, unmatched: res.unmatched.length, manifest: null };
    manifestLines = res.matched.map((m) => JSON.stringify(m));
  }
  if (write) {
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'merged.jsonl'), effective.map((r) => JSON.stringify(r)).join('\n') + (effective.length ? '\n' : ''));
    if (manifestLines) { await writeFile(join(outDir, 'training-manifest.jsonl'), manifestLines.join('\n') + (manifestLines.length ? '\n' : '')); rep.match.manifest = join(outDir, 'training-manifest.jsonl'); }
    const sets = labelSets(effective, { owner });
    const jl = (list) => list.map((r) => JSON.stringify(r)).join('\n') + (list.length ? '\n' : '');
    const labelDir = join(outDir, 'labels'); await mkdir(join(labelDir, 'by-reviewer'), { recursive: true });
    await writeFile(join(labelDir, 'consensus.jsonl'), jl(sets.consensus));
    await writeFile(join(labelDir, 'holdout.jsonl'), jl(sets.holdout));
    if (owner) await writeFile(join(labelDir, 'owner-only.jsonl'), jl(sets.owner));
    for (const [name, list] of Object.entries(sets.byReviewer)) await writeFile(join(labelDir, 'by-reviewer', `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}.jsonl`), jl(list));
    await writeFile(join(outDir, 'disagreements.jsonl'), jl(rep.people.disagreements));
    rep.labels = { dir: labelDir, consensus: sets.consensus.length, holdout: sets.holdout.length, owner: owner ? sets.owner.length : null, unresolved: sets.unresolved.length, reviewers: Object.fromEntries(Object.entries(sets.byReviewer).map(([k, v]) => [k, v.length])) };
    await writeFile(join(outDir, 'report.json'), JSON.stringify(rep, null, 2) + '\n');
  }
  return { rep, effective };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const [, v] = args.splice(i, 2); return v ?? null; };
  const photos = take('--photos'); const out = take('--out'); const owner = take('--owner');
  const noWrite = args.includes('--no-write'); const asJson = args.includes('--json');
  const folder = args.find((a) => !a.startsWith('--'));
  if (!folder) { console.error('Usage: node ingest-labels.mjs <folder> [--photos <root>] [--owner <name>] [--out <dir>] [--no-write] [--json]'); process.exit(2); }
  const { rep } = await ingest(resolve(folder), { photos: photos && resolve(photos), out: out && resolve(out), write: !noWrite, owner });
  console.log(asJson ? JSON.stringify(rep, null, 2) : formatReport(rep));
}
