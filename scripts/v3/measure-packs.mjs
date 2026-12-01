#!/usr/bin/env node
/**
 * Reproduces the V3 model-pack measurements in docs/models.md ("V3 packs in the browser"): fetches the pinned pack
 * files (scripts/v3/fetch-v3-packs.ts) and the CC0 photos (scripts/v3/subject-photos.mjs), runs the real-pack browser
 * spec (tests/v3-models-real.spec.ts, its own dev server), then prints a table per model and per photo from
 * test-results/v3-models-real.json. Nothing is uploaded; weights and photos stay in gitignored folders.
 *
 *     node scripts/v3/measure-packs.mjs
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchSubjectPhotos } from './subject-photos.mjs';

const env = { ...process.env, NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY ?? (process.env.HTTPS_PROXY ? '1' : undefined) };
const run = (command, args) => {
  const result = spawnSync(command, args, { stdio: 'inherit', env, shell: process.platform === 'win32' });
  return result.status ?? 1;
};

if (run(process.execPath, ['--import', 'tsx', 'scripts/v3/fetch-v3-packs.ts']) !== 0) process.exit(1);
const photos = await fetchSubjectPhotos();
const specStatus = run('npx', ['playwright', 'test', '-c', 'playwright.v3-packs.config.ts', '--trace', 'off', '--reporter=line']);

const result = JSON.parse(readFileSync(join('test-results', 'v3-models-real.json'), 'utf8'));
const local = (() => { try { return JSON.parse(readFileSync(join('public', 'models', 'bioclip2-local.json'), 'utf8')); } catch { return null; } })();
if (local) console.log('\nBioCLIP 2: LOCAL RE-EXPORT (tools/model-conversion/bioclip2_pack.py), not the pinned files.');
const sha = (file) => { try { return createHash('sha256').update(readFileSync(join('public', 'models', file))).digest('hex').slice(0, 12); } catch { return 'missing'; } };
const ids = { labels: ['siglip2-base-p16-224-int8', 'siglip2-base-p16-224-vision-int8.onnx'], boxes: ['rfdetr-nano-fp16', 'rfdetr-nano-fp16.onnx'], mask: ['sam21-hiera-tiny', 'sam21-hiera-tiny-encoder-int8.onnx_data'], species: ['bioclip2-image-fp16', 'bioclip2-image-fp16.onnx'] };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

console.log('\n| Model | File SHA-256 (first 12) | First call, incl. load (ms) | Median after (ms) | Calls | Offline calls answered |');
console.log('| --- | --- | --- | --- | --- | --- |');
for (const [stage, [id, file]] of Object.entries(ids)) {
  const calls = result.onlineMarks.filter((m) => m.stage === stage);
  const off = result.offlineMarks.filter((m) => m.stage === stage);
  console.log(`| ${id} | ${sha(file)} | ${calls[0]?.ms ?? 'not run'} | ${median(calls.slice(1).map((m) => m.ms)) ?? '-'} | ${calls.length} | ${off.filter((m) => m.answered).length}/${off.length} |`);
}
console.log(`\nInstall (Settings › Models, from the local host): ${JSON.stringify(result.installMs)} ms. Chromium RSS: ${result.rssStartMB} MB at start, ${result.rssAfterOnlineMB} MB after the online pass; main-thread JS heap ${Math.round((result.mainHeapBytes ?? 0) / 1e6)} MB.`);
console.log('\n| Photo | Licence | Labels | Kind | Subject (source, confidence) | Species stage | Outline stage |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
for (const photo of result.online) {
  const src = photos.find((p) => p.file === photo.name);
  const f = photo.found ?? {};
  console.log(`| [${photo.name}](${src?.page ?? ''}) | ${src?.licence ?? ''} | ${(f.labels ?? []).join(', ') || 'unknown'} | ${f.kind ?? 'unknown'} | ${f.subject ? `${f.subject.source}, ${f.subject.confidence}` : 'none'} | ${f.species ? `${f.species.common} (${f.species.scientific}), share ${f.species.share.toFixed(2)}` : photo.ready?.species} | ${photo.ready?.mask} |`);
}
process.exit(specStatus);
