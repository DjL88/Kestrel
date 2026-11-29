#!/usr/bin/env node
// Writes a small SYNTHETIC cards pack (no real photos): gradient pictures with a bright "subject", crop boxes, polygon masks
// and alpha-PNG masks, some good and some deliberately off. Use it to try crop and mask cards on the phone.
//   node demo/make-demo-pack.mjs [outDir] [count]      default: ./demo-pack, 8 pictures
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
export function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const W = 320; const H = 213;
function picture(i) {
  const px = new Uint8ClampedArray(W * H * 4);
  const cx = W * (0.35 + 0.3 * ((i * 37) % 10) / 10); const cy = H * 0.55; const rx = W * 0.14; const ry = H * 0.2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4; const t = (x / W + y / H) / 2;
    px[o] = 40 + 90 * t + (i * 23) % 40; px[o + 1] = 70 + 100 * (1 - t); px[o + 2] = 120 + 60 * t; px[o + 3] = 255;
    if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) { px[o] = 240; px[o + 1] = 210; px[o + 2] = 120; }
  }
  return { px, cx, cy, rx, ry };
}
function ellipseMask(cx, cy, rx, ry) {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1) px.set([255, 255, 255, 255], (y * W + x) * 4);
  return px;
}
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const clamp = (v) => Math.min(1, Math.max(0, v));

export async function makeDemoPack(dir, count = 8) {
  await mkdir(dir, { recursive: true });
  const items = [];
  for (let i = 0; i < count; i++) {
    const id = `demo${String(i + 1).padStart(2, '0')}`;
    const { px, cx, cy, rx, ry } = picture(i);
    await writeFile(join(dir, `${id}.png`), png(W, H, px));
    const bx = (cx - rx) / W; const by = (cy - ry) / H; const bw = (2 * rx) / W; const bh = (2 * ry) / H;
    // a good crop around the subject, a too-tight one, a too-loose one, one that cuts the subject in half
    const crops = [[bx - 0.12, by - 0.15, bw + 0.24, bh + 0.3], [bx + 0.02, by + 0.02, bw - 0.04, bh - 0.04], [0, 0, 1, 1], [bx + bw / 2, by, bw, bh]];
    const c = crops[i % 4].map(clamp); const box = [r4(c[0]), r4(c[1]), r4(Math.min(c[2], 1 - c[0])), r4(Math.min(c[3], 1 - c[1]))];
    items.push({ item_id: id, image: `${id}.png`, task: 'crop', candidate_id: 'c1', candidate: { kind: 'box', box, source: 'demo-crop' } });
    // a polygon around the subject (good or too small), and an alpha mask (good, or shifted so it misses)
    const k = i % 2 ? 1 : 0.55; const pts = Array.from({ length: 24 }, (_, j) => { const a = (j / 24) * Math.PI * 2; return [r4(clamp((cx + Math.cos(a) * rx * k) / W)), r4(clamp((cy + Math.sin(a) * ry * k) / H))]; });
    items.push({ item_id: id, image: `${id}.png`, task: 'mask', candidate_id: 'm1', candidate: { kind: 'polygon', polygons: [pts], source: 'demo-polygon' } });
    const shift = i % 3 === 0 ? W * 0.3 : 0;
    await writeFile(join(dir, `${id}.m2.png`), png(W, H, ellipseMask(cx + shift, cy, rx, ry)));
    items.push({ item_id: id, image: `${id}.png`, task: 'mask', candidate_id: 'm2', candidate: { kind: 'alpha', file: `${id}.m2.png`, source: 'demo-alpha' } });
  }
  await writeFile(join(dir, 'cards.json'), JSON.stringify({ format: 'inflight-swipe-cards/1', round: 0, items }, null, 1) + '\n');
  return { dir, pictures: count, cards: items.length };
}

if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) {
  const out = resolve(process.argv[2] || 'demo-pack');
  const r = await makeDemoPack(out, Number(process.argv[3] || 8));
  console.log(`Wrote ${r.pictures} synthetic pictures and ${r.cards} cards to ${r.dir}. On the phone choose "Judge crops" or "Judge cut-outs", then pick cards.json and every picture in that folder.`);
}
