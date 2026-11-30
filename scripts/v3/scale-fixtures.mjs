#!/usr/bin/env node
/**
 * A synthetic 2,000-photo shoot for the InFlight V3 large-import benchmark (tests/v3-scale.spec.ts).
 *
 *   node scripts/v3/scale-fixtures.mjs [--count 2000] [--edge 2048] [--raws 6] [--broken 3] [--out DIR] [--force]
 *
 * Writes JPEGs named and timed like a real wildlife/aviation shoot: scenes (a different light and background every
 * few minutes), bursts at 12 frames a second (3 to 25 frames, a subject moving across, some frames soft or badly
 * exposed), single frames between them, and EXIF capture times (DateTimeOriginal + SubSecTimeOriginal +
 * OffsetTimeOriginal), camera make and model and ISO. File modification times are the capture times. A few copies of
 * the synthetic RAW (tests/fixtures/synthetic-z8.dng, no preview inside) and a few broken files are mixed in, so the
 * benchmark also proves unreadable files are listed plainly and nothing is lost.
 *
 * Everything is drawn here from a fixed seed: no real photos. The output is cached (a manifest per settings) in the
 * system temp folder, outside the repository; pass --force to draw again. Encoding uses jpeg-js across worker threads.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism, tmpdir } from 'node:os';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';

const VERSION = 2;
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

// ------------------------------------------------------------------ deterministic randomness

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ the shoot plan (main thread, cheap)

const PALETTES = [
  { sky: [92, 140, 200], ground: [70, 96, 60], subject: [40, 36, 30] },    // blue sky over a marsh
  { sky: [210, 160, 110], ground: [120, 90, 60], subject: [30, 30, 34] },  // golden hour
  { sky: [150, 158, 166], ground: [90, 92, 88], subject: [220, 220, 215] }, // overcast, a white bird
  { sky: [40, 70, 120], ground: [20, 34, 40], subject: [200, 180, 60] },   // dusk, a lit aircraft
  { sky: [180, 205, 225], ground: [200, 196, 180], subject: [60, 50, 44] }, // bright beach
  { sky: [60, 110, 70], ground: [36, 60, 30], subject: [170, 90, 40] },    // woodland
];

export function planShoot({ count, raws, broken }) {
  const random = mulberry32(20261129);
  // Saturday 9 May 2026, 06:30 BST.
  let at = Date.UTC(2026, 4, 9, 5, 30, 0, 0);
  const frames = [];
  let scene = 0;
  let sceneLeft = 120 + Math.floor(random() * 120);
  let burst = 0;
  const jpegs = count - raws - broken;
  while (frames.length < jpegs) {
    if (sceneLeft <= 0) {
      scene += 1;
      sceneLeft = 120 + Math.floor(random() * 120);
      at += (2 + random() * 8) * 60_000; // a walk to the next spot
    } else {
      at += 3_000 + random() * 37_000;
    }
    const single = random() < 0.25;
    const size = single ? 1 : 3 + Math.floor(random() * 23);
    burst += 1;
    const start = { x: 0.15 + random() * 0.5, y: 0.25 + random() * 0.4 };
    const velocity = { x: (random() - 0.3) * 0.02, y: (random() - 0.5) * 0.01 };
    const radius = 0.05 + random() * 0.08;
    for (let i = 0; i < size && frames.length < jpegs; i += 1) {
      const roll = random();
      frames.push({
        kind: 'jpeg', scene, burst, frame: i, takenAt: Math.round(at),
        subject: { x: start.x + velocity.x * i, y: start.y + velocity.y * i, r: radius * (1 + 0.01 * i) },
        // Most frames sharp; some soft (missed focus, motion), a few too dark or too bright.
        soft: roll < 0.18, gain: roll > 0.95 ? 0.45 : roll > 0.92 ? 1.7 : 0.9 + random() * 0.2,
        iso: [100, 200, 400, 800, 1600, 3200, 6400][Math.floor(random() * 7)],
        seed: Math.floor(random() * 2 ** 31),
      });
      at += 1000 / 12;
    }
    sceneLeft -= size;
  }
  // RAWs and broken files spread evenly through the shoot, timed between their neighbours.
  const extras = [...Array.from({ length: raws }, () => 'raw'), ...Array.from({ length: broken }, (_, i) => (i % 2 ? 'broken-decode' : 'broken-format'))];
  extras.forEach((kind, index) => {
    const position = Math.floor(((index + 1) * jpegs) / (extras.length + 1)) + index;
    const before = frames[Math.max(0, position - 1)];
    frames.splice(position, 0, { kind, scene: before.scene, burst: -1, frame: 0, takenAt: before.takenAt + 500 });
  });
  frames.forEach((frame, index) => {
    const number = String(index + 1).padStart(4, '0');
    frame.name = frame.kind === 'raw' ? `DSC_${number}.DNG` : `DSC_${number}.JPG`;
  });
  return frames;
}

// ------------------------------------------------------------------ EXIF (a small TIFF block in APP1)

function exifSegment({ takenAt, iso }) {
  // Local wall-clock time at +01:00, as a camera set to BST records it.
  const local = new Date(takenAt + 3_600_000);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const stamp = `${local.getUTCFullYear()}:${pad(local.getUTCMonth() + 1)}:${pad(local.getUTCDate())} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
  const subsec = pad(local.getUTCMilliseconds(), 3);
  const ascii = (text) => Buffer.from(`${text}\0`, 'latin1');
  // Entries: [tag, type, value(Buffer for ASCII | number)]
  const ifd0 = [[0x010f, 2, ascii('SYNTHETIC')], [0x0110, 2, ascii('Bench Z')], [0x0132, 2, ascii(stamp)], [0x8769, 4, 0]];
  const exif = [[0x8827, 3, iso], [0x9003, 2, ascii(stamp)], [0x9011, 2, ascii('+01:00')], [0x9291, 2, ascii(subsec)]];
  const ifdSize = (entries) => 2 + entries.length * 12 + 4;
  const dataSize = (entries) => entries.reduce((sum, [, type, value]) => sum + (type === 2 && value.length > 4 ? value.length + (value.length % 2) : 0), 0);
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0) + dataSize(ifd0);
  ifd0[3][2] = exifOffset;
  const total = exifOffset + ifdSize(exif) + dataSize(exif);
  const tiff = Buffer.alloc(total);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(ifd0Offset, 4);
  const writeIfd = (entries, offset) => {
    tiff.writeUInt16BE(entries.length, offset);
    let data = offset + ifdSize(entries);
    entries.forEach(([tag, type, value], i) => {
      const at = offset + 2 + i * 12;
      tiff.writeUInt16BE(tag, at);
      tiff.writeUInt16BE(type, at + 2);
      if (type === 2) {
        tiff.writeUInt32BE(value.length, at + 4);
        if (value.length <= 4) value.copy(tiff, at + 8);
        else { tiff.writeUInt32BE(data, at + 8); value.copy(tiff, data); data += value.length + (value.length % 2); }
      } else if (type === 3) {
        tiff.writeUInt32BE(1, at + 4);
        tiff.writeUInt16BE(value, at + 8);
      } else {
        tiff.writeUInt32BE(1, at + 4);
        tiff.writeUInt32BE(value, at + 8);
      }
    });
    tiff.writeUInt32BE(0, offset + 2 + entries.length * 12);
  };
  writeIfd(ifd0, ifd0Offset);
  writeIfd(exif, exifOffset);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

/** jpeg-js output with an EXIF APP1 put straight after the start-of-image marker. */
function withExif(jpegBytes, frame) {
  const bytes = Buffer.from(jpegBytes);
  // jpeg-js writes SOI then APP0 (JFIF). Put APP1 after APP0.
  let at = 2;
  if (bytes[2] === 0xff && bytes[3] === 0xe0) at = 4 + bytes.readUInt16BE(4);
  return Buffer.concat([bytes.subarray(0, at), exifSegment(frame), bytes.subarray(at)]);
}

// ------------------------------------------------------------------ drawing (worker threads)

const NOISE_SIZE = 1 << 16;
let noiseCache = null;
/** Centred noise (-127.5..127.5) from a fixed seed. */
function noiseTable() {
  if (noiseCache) return noiseCache;
  const random = mulberry32(7);
  noiseCache = new Float32Array(NOISE_SIZE);
  for (let i = 0; i < NOISE_SIZE; i += 1) noiseCache[i] = (random() - 0.5) * 255;
  return noiseCache;
}

function drawFrame(frame, width, height) {
  const random = mulberry32(frame.seed);
  const palette = PALETTES[frame.scene % PALETTES.length];
  // Each scene is a little different from the last one with the same palette.
  const tint = ((frame.scene * 37) % 21) - 10;
  const data = new Uint8ClampedArray(width * height * 4);
  const cx = frame.subject.x * width, cy = frame.subject.y * height, r = frame.subject.r * Math.max(width, height);
  const edge = frame.soft ? r * 0.35 : 1.2;
  const stripe = frame.soft ? 0.15 : 1;
  const horizon = height * (0.62 + ((frame.scene * 13) % 10) / 100);
  // Tables instead of per-pixel sin() and random(): the same kind of picture, several times quicker to draw.
  const noise = noiseTable();
  const grainScale = (6 + frame.iso / 400) / 255;
  const sx9 = new Float32Array(width), cx9 = new Float32Array(width), sx21 = new Float32Array(width), sx8 = new Float32Array(width), cx8 = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    sx9[x] = Math.sin(x * 0.9); cx9[x] = Math.cos(x * 0.9); sx21[x] = Math.sin(x * 0.21); sx8[x] = Math.sin(x * 0.8); cx8[x] = Math.cos(x * 0.8);
  }
  // Light across the frame (sun to one side, a treeline, cloud banks), fixed for a scene, so a burst keeps the same
  // broad shapes from frame to frame the way a real one does. A flat sky would leave the difference hash to noise.
  const sceneRandom = mulberry32(1000 + frame.scene);
  const k1 = 1 + Math.floor(sceneRandom() * 2), k2 = 3 + Math.floor(sceneRandom() * 3);
  const p1 = sceneRandom() * Math.PI * 2, p2 = sceneRandom() * Math.PI * 2;
  const light = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    const u = (x / width) * Math.PI * 2;
    light[x] = 1 + 0.2 * Math.sin(u * k1 + p1) + 0.1 * Math.sin(u * k2 + p2);
  }
  const s = palette.subject;
  const top = Math.floor(cy - r - edge), bottom = Math.ceil(cy + r + edge);
  let n = Math.floor(random() * NOISE_SIZE);
  for (let y = 0; y < height; y += 1) {
    const sky = y < horizon;
    const base = sky ? palette.sky : palette.ground;
    const fall = sky ? 1 - 0.25 * (y / horizon) : 0.9 - 0.2 * ((y - horizon) / (height - horizon));
    const sy3 = Math.sin(y * 0.3), cy3 = Math.cos(y * 0.3), sy7 = Math.sin(y * 0.7), sy8 = Math.sin(y * 0.8), cy8 = Math.cos(y * 0.8);
    const r0 = base[0] * fall + tint, g0 = base[1] * fall, b0 = base[2] * fall - tint;
    const inRows = y >= top && y <= bottom;
    const dy = y - cy;
    n = (n + 7919) % NOISE_SIZE;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      // Background: gradient, grass texture below the horizon, sensor noise everywhere (more at high ISO).
      const grain = noise[(n + x) & (NOISE_SIZE - 1)] * grainScale;
      const grass = sky ? 0 : 10 * (sx9[x] * cy3 + cx9[x] * sy3) * sy7;
      const l = light[x];
      let R = r0 * l + grass + grain, G = g0 * l + grass + grain, B = b0 * l + grain;
      if (inRows) {
        // Subject: an ellipse with feather-like stripes, crisp or soft.
        const dx = (x - cx) / 1.6;
        const d = Math.sqrt(dx * dx + dy * dy);
        const cover = d <= r - edge ? 1 : d >= r + edge ? 0 : 0.5 - (d - r) / (2 * edge);
        if (cover > 0) {
          const feather = 1 + 0.35 * stripe * (sx8[x] * cy8 + cx8[x] * sy8) * sx21[x];
          R = R * (1 - cover) + s[0] * feather * cover;
          G = G * (1 - cover) + s[1] * feather * cover;
          B = B * (1 - cover) + s[2] * feather * cover;
        }
      }
      // A clamped array clamps and rounds.
      data[i] = R * frame.gain; data[i + 1] = G * frame.gain; data[i + 2] = B * frame.gain; data[i + 3] = 255;
    }
  }
  return data;
}

function workerMain() {
  const { frames, width, height, quality } = workerData;
  for (const frame of frames) {
    const pixels = drawFrame(frame, width, height);
    const encoded = jpeg.encode({ data: pixels, width, height }, quality).data;
    writeFileSync(frame.path, withExif(encoded, frame));
    const when = new Date(frame.takenAt);
    utimesSync(frame.path, when, when);
    parentPort.postMessage({ done: 1 });
  }
  parentPort.postMessage({ finished: true });
}

// ------------------------------------------------------------------ main

function parseArgs(argv) {
  const options = { count: 2000, edge: 1920, raws: 6, broken: 3, out: null, force: false, quality: 85 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[(i += 1)];
    if (arg === '--count') options.count = Number(next());
    else if (arg === '--edge') options.edge = Number(next());
    else if (arg === '--raws') options.raws = Number(next());
    else if (arg === '--broken') options.broken = Number(next());
    else if (arg === '--quality') options.quality = Number(next());
    else if (arg === '--out') options.out = next();
    else if (arg === '--force') options.force = true;
  }
  if (!Number.isInteger(options.count) || options.count < options.raws + options.broken + 1) throw new Error('--count is too small');
  return options;
}

/** Make (or reuse) the shoot; returns the manifest. Exported for the spec. */
export async function makeShoot(input = {}) {
  const options = { ...parseArgs([]), ...input };
  const width = options.edge;
  const height = Math.round((options.edge * 2) / 3);
  const out = options.out ?? join(tmpdir(), 'kestrel-v3-scale', `v${VERSION}-${options.count}-${width}-${options.raws}-${options.broken}-q${options.quality}`);
  const manifestPath = join(out, 'manifest.json');
  if (!options.force && existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (manifest.files.every((file) => existsSync(file.path))) return manifest;
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const frames = planShoot(options).map((frame) => ({ ...frame, path: join(out, frame.name) }));

  const started = Date.now();
  const raw = readFileSync(join(ROOT, 'tests', 'fixtures', 'synthetic-z8.dng'));
  for (const frame of frames) {
    const when = new Date(frame.takenAt);
    if (frame.kind === 'raw') writeFileSync(frame.path, raw);
    else if (frame.kind === 'broken-format') writeFileSync(frame.path, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7919) % 251)));
    else if (frame.kind === 'broken-decode') writeFileSync(frame.path, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(8000, 0x5a)]));
    else continue;
    utimesSync(frame.path, when, when);
  }

  const jpegs = frames.filter((frame) => frame.kind === 'jpeg');
  const threads = Math.max(1, Math.min(Math.floor(availableParallelism() / 2), 6)); // half the cores: the machine is shared
  let done = 0;
  await Promise.all(Array.from({ length: threads }, (_, t) => new Promise((resolveWorker, rejectWorker) => {
    const slice = jpegs.filter((_, index) => index % threads === t);
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { frames: slice, width, height, quality: options.quality } });
    worker.on('message', (message) => {
      if (message.done) {
        done += 1;
        if (done % 200 === 0) process.stderr.write(`  drawn ${done} of ${jpegs.length}\n`);
      }
      if (message.finished) resolveWorker();
    });
    worker.on('error', rejectWorker);
    worker.on('exit', (code) => { if (code !== 0) rejectWorker(new Error(`fixture worker stopped with ${code}`)); });
  })));

  const manifest = {
    version: VERSION, count: frames.length, width, height, quality: options.quality, seconds: (Date.now() - started) / 1000,
    scenes: new Set(frames.map((frame) => frame.scene)).size,
    bursts: new Set(frames.filter((frame) => frame.burst >= 0).map((frame) => frame.burst)).size,
    files: frames.map(({ name, path, kind, takenAt, scene, burst }) => ({ name, path, kind, takenAt, scene, burst })),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
  return manifest;
}

if (!isMainThread) {
  workerMain();
} else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = await makeShoot(parseArgs(process.argv.slice(2)));
  const first = manifest.files[0].path;
  console.log(JSON.stringify({ dir: dirname(first), count: manifest.count, scenes: manifest.scenes, bursts: manifest.bursts, size: `${manifest.width}x${manifest.height}`, seconds: manifest.seconds }));
}
