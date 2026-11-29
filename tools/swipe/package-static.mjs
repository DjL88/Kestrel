#!/usr/bin/env node
// Copies exactly the files the phone page needs (no tests, notes, Mac-side scripts or demo data) into a folder, for hosting.
//   node tools/swipe/package-static.mjs <out-dir>
// Used by services/v2proto/Dockerfile to put the page at /V2Proto/swipe/ behind the existing Google sign-in.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Keep in step with FILES in sw.js (a unit test checks they match).
export const RUNTIME_FILES = ['index.html', 'style.css', 'app.js', 'sw.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'lib/version.js', 'lib/rng.js', 'lib/hash.js', 'lib/colour.js', 'lib/queue.js', 'lib/exif.js', 'lib/records.js', 'lib/store.js', 'lib/exchange.js',
  'lib/plan.js', 'lib/prepare.js', 'lib/cards.js', 'lib/pack.js', 'lib/draw.js', 'lib/order.js'];

export async function packageStatic(out) {
  await rm(out, { recursive: true, force: true });
  for (const f of RUNTIME_FILES) { await mkdir(dirname(join(out, f)), { recursive: true }); await cp(join(here, f), join(out, f)); }
  return RUNTIME_FILES.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('Usage: node tools/swipe/package-static.mjs <out-dir>'); process.exit(2); }
  console.log(`Copied ${await packageStatic(resolve(process.argv[2]))} files to ${resolve(process.argv[2])}`);
}
