#!/usr/bin/env node
/**
 * The two Mac apps (Apple silicon and Intel) are built by two release jobs that each update the SAME draft release's
 * latest.json at about the same time, so whichever finishes last could leave the other Mac's entry out. The release
 * workflow's last job runs this: it writes both Mac entries again from the release's own update files and signatures,
 * keeps every other platform as it is, and stops unless every platform the updater serves is there.
 *
 *   node scripts/release/merge-mac-updater.mjs --manifest latest.json --release release.json --sigs <dir> \
 *     --repo DjL88/Kestrel --tag v26.12.0 --out merged/latest.json
 *
 * release.json is `gh release view <tag> --json assets`; <dir> holds the downloaded *.app.tar.gz.sig files.
 * Nothing is fetched or uploaded here; the workflow does that, and only ever to a draft release.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The Mac update files, as tauri-action names them for each target (…_aarch64.app.tar.gz, …_x64.app.tar.gz). */
export const MAC_UPDATE_FILES = {
  'darwin-aarch64': /_(aarch64|arm64)\.app\.tar\.gz$/i,
  'darwin-x86_64': /_(x64|x86_64)\.app\.tar\.gz$/i,
};
/** Every platform installed apps ask latest.json for (tauri's updater keys). */
export const REQUIRED_PLATFORMS = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64', 'linux-x86_64'];

/** The one Apple-silicon and one Intel update file among the release's files; an error for none, or more than one. */
export function macUpdateFiles(names) {
  const found = {};
  for (const [platform, pattern] of Object.entries(MAC_UPDATE_FILES)) {
    const matches = names.filter((name) => pattern.test(name));
    if (matches.length !== 1) {
      throw new Error(`${platform}: expected one update file matching ${pattern}, found ${matches.length}${matches.length ? ` (${matches.join(', ')})` : ''}.`);
    }
    found[platform] = matches[0];
  }
  return found;
}

export const releaseFileUrl = (repo, tag, name) => `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;

/**
 * latest.json with both Mac entries (and tauri-action's installer-specific `-app` keys) written from the release's files.
 * `signatures` maps each update file's name to its .sig text. Every other platform is kept exactly as it was.
 */
export function withMacEntries(manifest, { names, signatures, repo, tag }) {
  if (!manifest || typeof manifest !== 'object' || !manifest.platforms || typeof manifest.platforms !== 'object') {
    throw new Error('latest.json has no platforms.');
  }
  const platforms = { ...manifest.platforms };
  for (const [platform, name] of Object.entries(macUpdateFiles(names))) {
    const signature = String(signatures[name] ?? '').trim();
    if (!signature) throw new Error(`${platform}: ${name} has no signature (${name}.sig).`);
    const entry = { signature, url: releaseFileUrl(repo, tag, name) };
    platforms[platform] = entry;
    platforms[`${platform}-app`] = entry;
  }
  const missing = REQUIRED_PLATFORMS.filter((p) => !platforms[p] || !platforms[p].signature || !platforms[p].url);
  if (missing.length) throw new Error(`latest.json is missing ${missing.join(', ')}.`);
  if (platforms['darwin-aarch64'].url === platforms['darwin-x86_64'].url) throw new Error('Both Macs point at the same update file.');
  return { ...manifest, platforms };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, '')] = argv[i + 1];
  for (const key of ['manifest', 'release', 'sigs', 'repo', 'tag', 'out']) if (!out[key]) throw new Error(`--${key} is required.`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const a = args(process.argv.slice(2));
    const manifest = JSON.parse(readFileSync(a.manifest, 'utf8'));
    const names = JSON.parse(readFileSync(a.release, 'utf8')).assets.map((asset) => asset.name);
    const signatures = {};
    for (const name of Object.values(macUpdateFiles(names))) signatures[name] = readFileSync(join(a.sigs, `${name}.sig`), 'utf8');
    const merged = withMacEntries(manifest, { names, signatures, repo: a.repo, tag: a.tag });
    mkdirSync(dirname(a.out), { recursive: true });
    writeFileSync(a.out, `${JSON.stringify(merged, null, 2)}\n`);
    for (const platform of Object.keys(merged.platforms).sort()) console.log(`${platform}: ${merged.platforms[platform].url}`);
  } catch (problem) {
    console.error(`::error::${problem instanceof Error ? problem.message : String(problem)}`);
    process.exit(1);
  }
}
