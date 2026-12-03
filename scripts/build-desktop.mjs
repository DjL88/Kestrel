#!/usr/bin/env node
/**
 * Desktop builds fetch the bundled models and optional packs at BUILD time, never via a hidden network request at app
 * startup. RED models (see models/licences.json) are not carried.
 * The existing fetch script fails closed on missing bytes or SHA-256 mismatch.
 */
import { spawnSync } from 'node:child_process';
import { assertReleaseBuildArgs, assertChildSucceeded, assertLocalBetaServices, assertReleaseOnlineSettings, assertSiteOriginAllowed, missingDriveSettings, releaseModelSource } from './build-desktop-guard.mjs';
import { loadEnv } from 'vite';
import { readFileSync } from 'node:fs';
import { prepareDesktopPacks } from './desktop-packs.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
try {
assertReleaseBuildArgs(process.argv.slice(2));
// The same .env files Vite reads for the app, plus the environment, so the check sees what the build will see.
const buildEnv = { ...loadEnv('production', root, 'VITE_'), ...process.env };
assertLocalBetaServices(buildEnv);
if ((process.env.KESTREL_RELEASE ?? '1') !== '0') { assertReleaseOnlineSettings(buildEnv); assertSiteOriginAllowed(buildEnv, JSON.parse(readFileSync(new URL('../config/public-site.json', import.meta.url), 'utf8')).origin); }
if (buildEnv.VITE_SUBJECT_MASK_STAND_IN) throw new Error('VITE_SUBJECT_MASK_STAND_IN is a test double and must not be set for an installer.');
const noDrives = missingDriveSettings(buildEnv);
if (noDrives.length) console.warn('Note: cloud drive sign-in will be off for: ' + noDrives.join(', ') + ' (add them to .env.local; see docs/CLOUD-CONNECTORS.md).');
// BioCLIP 1 (species-*.json, bioclip-image-int8) stays RED and is never bundled (models/licences.json); BioCLIP 2 is a pack.
// The optional packs this installer carries and where it downloads the rest: the same step CI runs (scripts/desktop-packs.mjs).
// A release installer stops if a listed pack file (other than one pending upload) cannot be fetched (owner, 1 Dec 2026).
const packSettings = await prepareDesktopPacks(buildEnv, console, { strict: (process.env.KESTREL_RELEASE ?? '1') !== '0' });
const result = spawnSync(npx, ['tauri', 'build', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env,
    // Model packs and model updates come from the models bucket, checked against the pinned manifest key.
    ...releaseModelSource(buildEnv),
    // The packs it carries, the checksum host for the rest, and pinned upstream addresses (scripts/desktop-packs.mjs).
    ...packSettings,
    // Belt and braces with the Tauri CLI's own TAURI_ENV_PLATFORM: a desktop build must never ship the caching web
    // worker (see offline-build.ts).
    KESTREL_DESKTOP_BUILD: '1',
    // Installers are releases: the web build refuses an unknown commit or a changed tree (scripts/build-provenance.mjs).
    // A developer's local test installer can opt out with KESTREL_RELEASE=0, and Settings > Build information then says so.
    KESTREL_RELEASE: process.env.KESTREL_RELEASE ?? '1',
  },
});
assertChildSucceeded(result, 'Tauri release build');
} catch (error) {
  console.error('DESKTOP RELEASE BLOCKED: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
