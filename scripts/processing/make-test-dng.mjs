#!/usr/bin/env node
/**
 * A large synthetic RAW for timing the processing service and the V3 cloud Jobs path, with no real photo involved:
 * tests/fixtures/synthetic-z8.dng (a 96 x 64 uncompressed Bayer DNG drawn by hand) scaled up to a camera-sized sensor,
 * with a deterministic scene (sky gradient, a dark "bird", a bright "aircraft", fine stripes and sensor noise).
 *
 *   node scripts/processing/make-test-dng.mjs --out <file.dng> [--width 6048] [--height 4032] [--seed 1]
 *
 * 6048 x 4032 (24 MP) gives a 48.8 MB file: inside the 25-60 MB range of real RAWs and above Cloud Run's 32 MiB request
 * limit, so it exercises the two-step upload. Every tag of the fixture is kept except the size and strip tags.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function makeTestDng({ width = 6048, height = 4032, seed = 1 } = {}) {
  if (width % 2 || height % 2 || width < 16 || height < 16) throw new Error('width and height must be even and at least 16');
  const base = readFileSync(join(ROOT, 'tests/fixtures/synthetic-z8.dng'));
  const view = new DataView(base.buffer, base.byteOffset, base.byteLength);
  if (base.toString('latin1', 0, 2) !== 'II') throw new Error('unexpected fixture byte order');
  const ifd = view.getUint32(4, true);
  const entries = view.getUint16(ifd, true);
  let stripOffset = 0;
  const head = Buffer.from(base);
  const hv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  for (let i = 0; i < entries; i += 1) {
    const at = ifd + 2 + i * 12;
    const tag = view.getUint16(at, true);
    const set = (value) => hv.setUint32(at + 8, value, true);
    if (tag === 256) set(width);
    else if (tag === 257 || tag === 278) set(height);
    else if (tag === 279) set(width * height * 2);
    else if (tag === 273) stripOffset = view.getUint32(at + 8, true);
  }
  if (stripOffset !== base.byteLength - 96 * 64 * 2) throw new Error('unexpected fixture layout');
  const out = Buffer.alloc(stripOffset + width * height * 2);
  head.copy(out, 0, 0, stripOffset);
  const white = 15520;
  let s = seed >>> 0 || 1;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const data = new Uint16Array(out.buffer, out.byteOffset + stripOffset, width * height);
  // Seed 1 is the original scene; other seeds move the subjects and change the light, so copies read as different photos.
  const k = (seed - 1) % 7;
  const birdX = 0.35 + 0.05 * k, birdY = 0.55 - 0.03 * k, planeY = 0.3 + 0.04 * k, light = 1 - 0.08 * k;
  for (let y = 0; y < height; y += 1) {
    const v = y / height;
    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      // RGGB: which colour this photosite sees.
      const c = (y & 1) === 0 ? ((x & 1) === 0 ? 0 : 1) : ((x & 1) === 0 ? 1 : 2);
      let r = (0.25 + 0.35 * (1 - v)) * light, g = (0.35 + 0.3 * (1 - v)) * light, b = (0.55 + 0.35 * (1 - v)) * light;
      const dx = u - birdX, dy = v - birdY;
      if (dx * dx / 0.012 + dy * dy / 0.004 < 1) { r = 0.06; g = 0.05; b = 0.04; }
      const ax = u - 0.72, ay = v - planeY;
      if (Math.abs(ay) < 0.015 && Math.abs(ax) < 0.12) { r = 0.92; g = 0.9; b = 0.88; }
      if (v > 0.85) { const stripe = ((x >> 1) & 1) ? 0.15 : 0; r = 0.3 + stripe; g = 0.4 + stripe; b = 0.2 + stripe; }
      const level = (c === 0 ? r * 0.55 : c === 1 ? g : b * 0.7) + (rand() - 0.5) * 0.02;
      data[y * width + x] = Math.max(0, Math.min(white, Math.round(level * white)));
    }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
  const target = arg('out');
  if (!target) { console.error('usage: make-test-dng.mjs --out <file.dng> [--width 6048] [--height 4032] [--seed 1]'); process.exit(2); }
  const bytes = makeTestDng({ width: Number(arg('width', 6048)), height: Number(arg('height', 4032)), seed: Number(arg('seed', 1)) });
  writeFileSync(target, bytes);
  console.log(`${target}  ${(bytes.byteLength / 1e6).toFixed(1)} MB`);
}
