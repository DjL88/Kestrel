import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DESKTOP_PACK_UPSTREAM } from './build-desktop-guard.mjs';
import { DEFAULT_HOST } from './fetch-bundled-models.mjs';
import { desktopPackEnv, githubEnvLines } from './desktop-packs.mjs';

test('the pack settings list the carried packs, the checksum host and every pinned upstream address', () => {
  const env = desktopPackEnv(['rfdetr-nano-fp16']);
  assert.equal(env.VITE_BUNDLED_PACKS, 'rfdetr-nano-fp16');
  assert.equal(env.VITE_MODEL_PACK_HOST, DEFAULT_HOST);
  for (const [name, { url }] of Object.entries(DESKTOP_PACK_UPSTREAM)) assert.equal(env[name], url);
  assert.equal(desktopPackEnv([]).VITE_BUNDLED_PACKS, '');
});

test('a configured host or address wins', () => {
  const env = desktopPackEnv([], { VITE_MODEL_PACK_HOST: 'https://mirror.test/packs', VITE_SIGLIP2_MODEL_URL: 'https://mirror.test/s.onnx' });
  assert.equal(env.VITE_MODEL_PACK_HOST, 'https://mirror.test/packs');
  assert.equal(env.VITE_SIGLIP2_MODEL_URL, 'https://mirror.test/s.onnx');
});

test('GITHUB_ENV lines are one per setting and a line break is refused', () => {
  assert.equal(githubEnvLines({ A: '1', B: 'x,y' }), 'A=1\nB=x,y\n');
  assert.throws(() => githubEnvLines({ A: 'x\nEVIL=1' }), /line break/);
});

test('CI desktop builds run the same pack step as a local build', () => {
  for (const workflow of ['desktop.yml', 'release.yml']) {
    const text = readFileSync(new URL(`../.github/workflows/${workflow}`, import.meta.url), 'utf8');
    const packs = text.indexOf('node scripts/desktop-packs.mjs --github-env');
    assert.ok(packs > 0, `${workflow} runs scripts/desktop-packs.mjs`);
    const build = workflow === 'release.yml' ? text.indexOf('tauri-apps/tauri-action') : text.indexOf('npx tauri build');
    assert.ok(build > packs, `${workflow}: the packs step comes before the app build`);
  }
});

test('a missing pending file only leaves its pack a download; any other missing file is required', async () => {
  const { missingPackFiles } = await import('./desktop-packs.mjs');
  const entries = [{ pack: 'a', file: 'a.onnx' }, { pack: 'b', file: 'b.onnx', pending: true }, { pack: 'c', file: 'c.onnx' }];
  const missing = missingPackFiles(entries, new Set(['c.onnx']));
  assert.deepEqual(missing.required.map((e) => e.file), ['a.onnx']);
  assert.deepEqual(missing.pending.map((e) => e.file), ['b.onnx']);
  assert.deepEqual(missingPackFiles(entries, new Set(['a.onnx', 'c.onnx'])).required, []);
});

test('release CI stops on a missing pack file; the PR desktop build does not', () => {
  assert.match(readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8'), /desktop-packs\.mjs --github-env --strict/);
  assert.doesNotMatch(readFileSync(new URL('../.github/workflows/desktop.yml', import.meta.url), 'utf8'), /--strict/);
});

// Review of #2128: the BioCLIP 2 lists were fetched while its image encoder was pending, so every installer carried
// about 67 MB of lists the app never read from it, and the size in the build log left them out.
const sha = (n) => String(n).repeat(64).slice(0, 64);
const reviewList = {
  notices: { keep: ['docs/notices/rfdetr.txt', 'docs/notices/licences/Apache-2.0.txt'], held: ['docs/notices/bioclip2.txt'] },
  files: [
    { pack: 'keep', file: 'keep.onnx', sha256: sha(1), bytes: 100 },
    { pack: 'held', file: 'held.onnx', sha256: sha(2), bytes: 1000, pending: true },
    { pack: 'held', file: 'held-list.json', sha256: sha(3), bytes: 50 },
  ],
};

test('a pack whose pending file is missing is held back: its other files are not fetched', async () => {
  const { fetchPacks } = await import('./desktop-packs.mjs');
  const asked = [];
  const fetchFiles = async (entries) => {
    asked.push(...entries.map((e) => e.file));
    return {
      present: new Set(entries.filter((e) => e.file !== 'held.onnx').map((e) => e.file)),
      problems: entries.some((e) => e.file === 'held.onnx') ? ['404 held.onnx'] : [],
    };
  };
  const result = await fetchPacks(reviewList.files, 'unused', fetchFiles);
  assert.deepEqual(asked.sort(), ['held.onnx', 'keep.onnx']);
  assert.deepEqual([...result.heldBack], ['held']);
  assert.deepEqual([...result.present], ['keep.onnx']);
  assert.deepEqual(result.problems, [], 'an expected pending 404 is not reported as a problem');
});

test('once the pending file is fetched, the rest of its pack is fetched too', async () => {
  const { fetchPacks } = await import('./desktop-packs.mjs');
  const fetchFiles = async (entries) => ({ present: new Set(entries.map((e) => e.file)), problems: [] });
  const result = await fetchPacks(reviewList.files, 'unused', fetchFiles);
  assert.deepEqual([...result.present].sort(), ['held-list.json', 'held.onnx', 'keep.onnx']);
  assert.equal(result.heldBack.size, 0);
});

test('files of a held-back pack are not required, so a strict release build still goes ahead', async () => {
  const { missingPackFiles } = await import('./desktop-packs.mjs');
  const missing = missingPackFiles(reviewList.files, new Set(['keep.onnx']), new Set(['held']));
  assert.deepEqual(missing.required, []);
  assert.deepEqual(missing.pending.map((e) => e.file), ['held.onnx']);
});

test('the build removes files of packs it does not carry from public/models and logs the carried size', async () => {
  const { mkdtempSync, writeFileSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { prepareDesktopPacks, strayPackFiles, carriedBytes } = await import('./desktop-packs.mjs');
  assert.deepEqual(strayPackFiles(reviewList.files, ['keep']), ['held.onnx', 'held-list.json']);
  assert.equal(carriedBytes(reviewList.files, ['keep']), 100);
  const folder = mkdtempSync(join(tmpdir(), 'desktop-packs-'));
  const resourceFolder = mkdtempSync(join(tmpdir(), 'desktop-pack-resources-'));
  try {
    // A list left over from an earlier build, before its pack was held back.
    writeFileSync(join(folder, 'held-list.json'), 'old');
    writeFileSync(join(folder, 'keep.onnx'), 'm'.repeat(100));
    // And the same left in the installer resources by an earlier build.
    writeFileSync(join(resourceFolder, 'held-list.json'), 'old');
    writeFileSync(join(resourceFolder, 'README.md'), 'keep me');
    const fetchFiles = async (entries) => ({ present: new Set(entries.filter((e) => e.file === 'keep.onnx').map((e) => e.file)), problems: [] });
    const lines = [];
    const log = { log: (m) => lines.push(m), warn: (m) => lines.push(m) };
    const env = await prepareDesktopPacks({}, log, { strict: true, folder, resourceFolder, fetchFiles, listText: JSON.stringify(reviewList) });
    assert.equal(env.VITE_BUNDLED_PACKS, 'keep');
    assert.equal(env.VITE_PACKS_IN_RESOURCES, '1');
    assert.equal(existsSync(join(folder, 'held-list.json')), false);
    assert.equal(existsSync(join(folder, 'keep.onnx')), true);
    // The carried pack is staged as an installer resource with its licence and notices; nothing of the held-back pack is.
    const { readdirSync } = await import('node:fs');
    assert.deepEqual(readdirSync(resourceFolder).sort(), ['Apache-2.0.txt', 'README.md', 'THIRD-PARTY-MODELS.md', 'keep.onnx', 'rfdetr.txt']);
    assert.ok(lines.some((m) => m.includes('keep (0.0 MB of pack files, as installer resources)')), lines.join('\n'));
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(resourceFolder, { recursive: true, force: true });
  }
});

test('in the real list, no file of a pack held back by a pending file is fetched', async () => {
  const { fetchPacks } = await import('./desktop-packs.mjs');
  const { readList } = await import('./fetch-bundled-models.mjs');
  const list = readList(readFileSync(new URL('../models/desktop-packs.json', import.meta.url), 'utf8'));
  const fetchFiles = async (entries) => ({ present: new Set(entries.filter((e) => e.pending !== true).map((e) => e.file)), problems: [] });
  const result = await fetchPacks(list, 'unused', fetchFiles);
  for (const entry of list) {
    if (result.heldBack.has(entry.pack)) assert.equal(result.present.has(entry.file), false, `${entry.file} would ride into the installer unused`);
  }
});

test('the embed limit holds back BioCLIP 2 only when packs are embedded; as installer resources every pack ships', async () => {
  const { packsTooLargeToEmbed, EMBED_LIMIT_BYTES, prepareDesktopPacks } = await import('./desktop-packs.mjs');
  const { readList } = await import('./fetch-bundled-models.mjs');
  const list = readList(readFileSync(new URL('../models/desktop-packs.json', import.meta.url), 'utf8'));
  // BioCLIP 2's 608 MB encoder would be unpacked in memory on each read and doubled in a universal Mac installer.
  assert.deepEqual([...packsTooLargeToEmbed(list)], ['bioclip2-image-fp16']);
  assert.ok(list.filter((e) => !e.file.startsWith('bioclip2-')).every((e) => e.bytes <= EMBED_LIMIT_BYTES));
  assert.equal(packsTooLargeToEmbed(list, null).size, 0, 'no limit when packs are installer resources');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const folder = mkdtempSync(join(tmpdir(), 'desktop-packs-embed-'));
  const resourceFolder = mkdtempSync(join(tmpdir(), 'desktop-pack-resources-embed-'));
  try {
    const list2 = { notices: { ...reviewList.notices, big: ['docs/notices/sam2.txt'] }, files: [{ ...reviewList.files[0] }, { pack: 'big', file: 'big.onnx', sha256: sha(4), bytes: 200 }] };
    for (const entry of list2.files) writeFileSync(join(folder, entry.file), Buffer.alloc(entry.bytes));
    const asked = [];
    const fetchFiles = async (entries) => { asked.push(...entries.map((e) => e.file)); return { present: new Set(entries.map((e) => e.file)), problems: [] }; };
    const log = { log: () => undefined, warn: () => undefined };
    const resources = await prepareDesktopPacks({}, log, { strict: true, folder, resourceFolder, fetchFiles, listText: JSON.stringify(list2) });
    assert.equal(resources.VITE_BUNDLED_PACKS, 'keep,big', 'by default (installer resources) the large pack ships');
    asked.length = 0;
    const embedded = await prepareDesktopPacks({}, log, { strict: true, folder, resourceFolder, fetchFiles, listText: JSON.stringify(list2), embedLimit: 150 });
    assert.equal(embedded.VITE_BUNDLED_PACKS, 'keep', 'with a limit, the large pack is held back and the build goes ahead');
    assert.deepEqual(asked, ['keep.onnx'], 'and its file is not fetched');
  } finally {
    rmSync(folder, { recursive: true, force: true });
    rmSync(resourceFolder, { recursive: true, force: true });
  }
});
