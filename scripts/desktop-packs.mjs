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
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { desktopPackUpstream } from './build-desktop-guard.mjs';
import { DEFAULT_HOST, completePacks, fetchList, readList } from './fetch-bundled-models.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The pack settings for a build, given the packs this installer carries. A value already set in `env` wins. */
export function desktopPackEnv(bundledPacks, env = {}) {
  return {
    VITE_BUNDLED_PACKS: bundledPacks.join(','),
    // The packs it does not carry can still be downloaded, from the models bucket by checksum.
    VITE_MODEL_PACK_HOST: env.VITE_MODEL_PACK_HOST || DEFAULT_HOST,
    // V3 packs the bucket does not hold yet download from their pinned upstream revision (checked by SHA-256 as ever).
    ...desktopPackUpstream(env),
  };
}

/**
 * The listed files that are not in place, split into those still waiting for their bucket upload (`pending`) and those
 * that should have been there (`required`).
 */
export function missingPackFiles(entries, present) {
  const missing = entries.filter((entry) => !present.has(entry.file));
  return { pending: missing.filter((entry) => entry.pending === true), required: missing.filter((entry) => entry.pending !== true) };
}

/**
 * Fetch the packs this installer carries and work out the build settings. With `strict` (release installers), a listed
 * file that is not pending and cannot be fetched stops the build, so an installer never quietly drops a pack the owner
 * asked to ship inside it (1 Dec 2026). A pending file only leaves its pack a download, and the build says so.
 */
export async function prepareDesktopPacks(env = process.env, log = console, { strict = env.KESTREL_RELEASE === '1' } = {}) {
  const packList = readList(readFileSync(join(root, 'models', 'desktop-packs.json'), 'utf8'));
  const packFetch = await fetchList(packList, join(root, 'public', 'models'));
  const bundledPacks = completePacks(packList, packFetch.present);
  for (const problem of packFetch.problems) log.warn('Note: ' + problem);
  const missing = missingPackFiles(packList, packFetch.present);
  if (missing.pending.length) log.warn(`Pending upload, so left out of this installer and still a download: ${[...new Set(missing.pending.map((e) => e.pack))].join(', ')} (${missing.pending.map((e) => e.file).join(', ')}).`);
  if (strict && missing.required.length) {
    throw new Error(`These pack files are listed in models/desktop-packs.json but could not be fetched and checked: ${missing.required.map((e) => e.file).join(', ')}. A release installer must carry them. Check the models bucket (node scripts/fetch-bundled-models.mjs --upload-commands), or mark a file "pending": true until it is uploaded.`);
  }
  log.log(`Optional packs in this installer: ${bundledPacks.length ? bundledPacks.join(', ') : 'none'}. Any others stay downloads.`);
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
