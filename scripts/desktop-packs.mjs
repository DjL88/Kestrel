#!/usr/bin/env node
/**
 * The optional model packs a desktop installer carries and where it downloads the rest: one step shared by the local
 * build (scripts/build-desktop.mjs, so scripts/windows/Build-Kestrel.ps1) and CI (.github/workflows/desktop.yml and
 * release.yml), so every installer offers the same packs.
 *
 * Fetches each file in models/desktop-packs.json into public/models/ (checked against its size and SHA-256; a pack whose
 * files cannot all be had is left out and stays a download), then returns the build settings: VITE_BUNDLED_PACKS, the
 * checksum host for packs it does not carry, and the pinned upstream addresses for packs the bucket does not hold yet.
 *
 *   node scripts/desktop-packs.mjs --github-env            # CI: fetch, then add the settings to $GITHUB_ENV for later steps
 *   node scripts/desktop-packs.mjs --github-env --strict   # release CI: also stop when a listed, non-pending file is missing
 */
import { appendFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { desktopPackUpstream } from './build-desktop-guard.mjs';
import { DEFAULT_HOST, completePacks, fetchList, readList } from './fetch-bundled-models.mjs';
import { PACK_RESOURCE_DIR, readPackNotices, stagePackResources } from './pack-resources.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The pack settings for a build, given the packs this installer carries. A value already set in `env` wins. */
export function desktopPackEnv(bundledPacks, env = {}) {
  return {
    VITE_BUNDLED_PACKS: bundledPacks.join(','),
    // They are installer resources read from disk, not part of the app's embedded web files (scripts/pack-resources.mjs).
    VITE_PACKS_IN_RESOURCES: '1',
    // The packs it does not carry can still be downloaded, from the models bucket by checksum.
    VITE_MODEL_PACK_HOST: env.VITE_MODEL_PACK_HOST || DEFAULT_HOST,
    // V3 packs the bucket does not hold yet download from their pinned upstream revision (checked by SHA-256 as ever).
    ...desktopPackUpstream(env),
  };
}

/**
 * The listed files that are not in place, split into those still waiting for their bucket upload (`pending`) and those
 * that should have been there (`required`). A file of a pack held back because its pending file is missing is neither:
 * it was not fetched on purpose, so it does not stop a release build.
 */
export function missingPackFiles(entries, present, heldBack = new Set()) {
  const missing = entries.filter((entry) => !present.has(entry.file));
  return {
    pending: missing.filter((entry) => entry.pending === true),
    required: missing.filter((entry) => entry.pending !== true && !heldBack.has(entry.pack)),
  };
}

/** Megabytes, to one decimal place, for the build log. */
const megabytes = (bytes) => (bytes / 1e6).toFixed(1);

/**
 * Fetch the packs pack by pack. A pack's pending files come first: when one cannot be had, the pack is held back and
 * none of its other files are fetched, because the installer would carry them unused and the person would download them
 * again with the pack. Returns the files in place, the held-back packs and the problems met.
 */
export async function fetchPacks(entries, folder, fetchFiles = fetchList) {
  const present = new Set();
  const heldBack = new Set();
  const problems = [];
  for (const pack of new Set(entries.map((entry) => entry.pack))) {
    const files = entries.filter((entry) => entry.pack === pack);
    const pending = files.filter((entry) => entry.pending === true);
    const first = pending.length ? await fetchFiles(pending, folder) : { present: new Set(), problems: [] };
    for (const file of first.present) present.add(file);
    if (pending.some((entry) => !first.present.has(entry.file))) { heldBack.add(pack); continue; }
    problems.push(...first.problems);
    const rest = await fetchFiles(files.filter((entry) => entry.pending !== true), folder);
    for (const file of rest.present) present.add(file);
    problems.push(...rest.problems);
  }
  return { present, heldBack, problems };
}

/**
 * Listed files of every pack this installer does not carry. public/ is copied whole into the app, so these must not be
 * left in public/models, or the installer carries files the app never reads (a pack is used only when all its files are).
 */
export function strayPackFiles(entries, bundledPacks) {
  const carried = new Set(bundledPacks);
  return entries.filter((entry) => !carried.has(entry.pack)).map((entry) => entry.file);
}

/**
 * The largest pack file this step lets ride into the app's web files. Tauri embeds the built dist/ inside the
 * executable (brotli), so each read of an embedded file is unpacked in memory on top of the program's own copy, and a
 * universal macOS installer holds one copy per architecture. BioCLIP 2's 608 MB encoder would put that installer near
 * GitHub's 2 GiB per-file limit, so such a pack is held back when packs are embedded. Desktop builds now carry packs as
 * installer resources read from disk (scripts/pack-resources.mjs), so prepareDesktopPacks applies no limit by default.
 */
export const EMBED_LIMIT_BYTES = 128 * 1024 * 1024;

/** Packs with a file over `limit` bytes (none when `limit` is null: packs are not embedded). */
export function packsTooLargeToEmbed(entries, limit = EMBED_LIMIT_BYTES) {
  if (limit == null) return new Set();
  return new Set(entries.filter((entry) => entry.bytes > limit).map((entry) => entry.pack));
}

/** Bytes of pack files this installer carries, for the build log. */
export function carriedBytes(entries, bundledPacks) {
  const carried = new Set(bundledPacks);
  return entries.filter((entry) => carried.has(entry.pack)).reduce((sum, entry) => sum + entry.bytes, 0);
}

/**
 * Fetch the packs this installer carries and work out the build settings. With `strict` (release installers), a listed
 * file that is not pending and cannot be fetched stops the build, so an installer never quietly drops a pack the owner
 * asked to ship inside it (1 Dec 2026). A pending file only leaves its pack a download, and the build says so.
 */
export async function prepareDesktopPacks(env = process.env, log = console, { strict = env.KESTREL_RELEASE === '1', folder = join(root, 'public', 'models'), resourceFolder = PACK_RESOURCE_DIR, fetchFiles = fetchList, listText, embedLimit = null } = {}) {
  const text = listText ?? readFileSync(join(root, 'models', 'desktop-packs.json'), 'utf8');
  const packList = readList(text);
  // The carried packs are installer resources here (stagePackResources below), so no limit applies by default; a caller
  // that embeds packs in the web files passes EMBED_LIMIT_BYTES, and a pack with a larger file is held back (a download).
  const tooLarge = packsTooLargeToEmbed(packList, embedLimit);
  if (tooLarge.size) log.warn(`Too large to embed in the app's executable, so left out of this installer and still a download: ${[...tooLarge].join(', ')} (a file over ${megabytes(embedLimit)} MB). Such packs ship once packs are installer resources.`);
  const packFetch = await fetchPacks(packList.filter((entry) => !tooLarge.has(entry.pack)), folder, fetchFiles);
  for (const pack of tooLarge) packFetch.heldBack.add(pack);
  const bundledPacks = completePacks(packList, packFetch.present);
  for (const problem of packFetch.problems) log.warn('Note: ' + problem);
  const missing = missingPackFiles(packList, packFetch.present, packFetch.heldBack);
  if (missing.pending.length) log.warn(`Pending upload, so left out of this installer and still a download: ${[...new Set(missing.pending.map((e) => e.pack))].join(', ')} (${missing.pending.map((e) => e.file).join(', ')}).`);
  if (strict && missing.required.length) {
    throw new Error(`These pack files are listed in models/desktop-packs.json but could not be fetched and checked: ${missing.required.map((e) => e.file).join(', ')}. A release installer must carry them. Check the models bucket (node scripts/fetch-bundled-models.mjs --upload-commands), or mark a file "pending": true until it is uploaded.`);
  }
  // A pack this installer does not carry leaves none of its files in public/models, so none of them ride into the app.
  for (const file of strayPackFiles(packList, bundledPacks)) {
    const path = join(folder, file);
    if (existsSync(path)) { rmSync(path, { force: true }); log.log(`Removed ${file}: its pack is not in this installer.`); }
  }
  // The carried packs become installer resources (one copy per installer, read from disk); the web build strips them
  // from the app's embedded files (scripts/pack-resources.mjs).
  // Each carried pack's licence and notice files go beside it (models/desktop-packs.json "notices").
  const staged = stagePackResources(packList, bundledPacks, folder, resourceFolder, readPackNotices(text));
  for (const file of staged.removed) log.log(`Removed ${file} from the installer resources: it is not a pack file this installer carries.`);
  log.log(`Optional packs in this installer: ${bundledPacks.length ? bundledPacks.join(', ') : 'none'} (${megabytes(carriedBytes(packList, bundledPacks))} MB of pack files, as installer resources). Any others stay downloads.`);
  return desktopPackEnv(bundledPacks, env);
}

/** KEY=value lines for $GITHUB_ENV. Values are single-line by construction; anything else is refused. */
export function githubEnvLines(settings) {
  return Object.entries(settings).map(([name, value]) => {
    if (/[\r\n]/.test(value)) throw new Error(`${name} has a line break, so it cannot go in GITHUB_ENV.`);
    return `${name}=${value}\n`;
  }).join('');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const settings = await prepareDesktopPacks(process.env, console, { strict: process.argv.includes('--strict') || process.env.KESTREL_RELEASE === '1' });
    if (process.argv.includes('--github-env')) {
      if (!process.env.GITHUB_ENV) throw new Error('--github-env needs GITHUB_ENV (run it in GitHub Actions).');
      appendFileSync(process.env.GITHUB_ENV, githubEnvLines(settings));
    }
    for (const [name, value] of Object.entries(settings)) console.log(`${name}=${value}`);
  } catch (error) {
    console.error('DESKTOP PACKS FAILED: ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}
