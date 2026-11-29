/**
 * Noise-model calibration against burst pairs. For every `burst-a` entry of the selection (its adjacent frame is `partner`) it develops both
 * frames, reads the blind noise model from the first, and compares it with the frame-difference noise of the pair in the quiet blocks
 * (`readBurst`). Prints, per camera and ISO band, the median ratio (model sd / frame-difference sd; 1 = agreement) and the scale that would
 * bring it to 1. A scale is only worth putting in `NOISE_READ_SCALE` (ownDenoise.ts) when several pairs of the same camera and band agree.
 *
 *   npx tsx scripts/denoise-real/calibrate.ts --selection <selection.json> --develop <develop_full16> --work <scratch folder> [--out <json>]
 *
 * Numbers only: nothing but ratios and counts is written. Subject movement inflates the frame difference, so a pair whose ratio sits far
 * below the others (and has few blocks) is movement, not noise: read the table before trusting a scale.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeSrgb16 } from '../../src/core/linearRgb16';
import { estimateNoiseModelFrom } from '../../src/core/ownDenoise';
import { chooseBlocks, readBurst, scanBlocks, type Frame16 } from './metrics';

interface Entry { id: string; camera: string; iso: number; path: string; role: string; partner?: string }
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const need = (name: string) => { const v = arg(name); if (!v) { console.error(`missing --${name}`); process.exit(2); } return v; };

function develop(bin: string, raw: string, scratch: string): Frame16 {
  const res = spawnSync(bin, [raw, scratch], { stdio: ['ignore', 'ignore', 'pipe'] });
  if (res.status !== 0) throw new Error(`develop failed: ${String(res.stderr).slice(0, 300)}`);
  const b = readFileSync(scratch); rmSync(scratch);
  return { width: b.readUInt32LE(0), height: b.readUInt32LE(4), data: new Uint16Array(b.buffer.slice(b.byteOffset + 8, b.byteOffset + b.length)) };
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : NaN; };
const band = (iso: number) => iso < 800 ? 'iso<800' : iso < 3200 ? '800-3199' : iso < 8000 ? '3200-7999' : iso < 16000 ? '8000-15999' : '16000+';

const sel: Entry[] = JSON.parse(readFileSync(need('selection'), 'utf8')), bin = need('develop'), work = need('work');
const rows: { camera: string; band: string; ratio: number; blocks: number; id: string }[] = [];
for (const e of sel.filter(s => s.role === 'burst-a' && s.partner)) {
  const a = develop(bin, e.path, join(work, `${e.id}.cal.rgb16`)), b = develop(bin, e.partner!, join(work, `${e.id}.calp.rgb16`));
  if (a.width !== b.width || a.height !== b.height) continue;
  const model = estimateNoiseModelFrom((x, y) => decodeSrgb16(a.data[(y * a.width + x) * 3 + 1]), (x, y) => { const v = a.data[(y * a.width + x) * 3 + 1]; return v === 0 || v === 65535; }, a.width, a.height);
  if (!model) { console.log(e.id.slice(0, 6), 'no model'); continue; }
  const r = readBurst(a, b, chooseBlocks(scanBlocks(a)).quiet, model);
  console.log(e.id.slice(0, 6), e.camera, e.iso, `blocks ${r.blocks}`, `ratio ${r.ratioMedian.toFixed(2)} (p25 ${r.ratioP25.toFixed(2)}, p75 ${r.ratioP75.toFixed(2)})`);
  if (r.blocks >= 3) rows.push({ camera: e.camera, band: band(e.iso), ratio: r.ratioMedian, blocks: r.blocks, id: e.id });
}
const groups = new Map<string, typeof rows>();
for (const r of rows) groups.set(`${r.camera} | ${r.band}`, [...(groups.get(`${r.camera} | ${r.band}`) ?? []), r]);
console.log('\ncamera | ISO band | pairs | median ratio | scale to apply to the model sd');
const table = [...groups].map(([k, g]) => ({ key: k, pairs: g.length, ratio: median(g.map(r => r.ratio)), scale: 1 / median(g.map(r => r.ratio)) }));
for (const t of table) console.log(`${t.key} | ${t.pairs} | ${t.ratio.toFixed(2)} | ${t.scale.toFixed(2)}`);
const out = arg('out'); if (out) writeFileSync(out, JSON.stringify(table, null, 1));
