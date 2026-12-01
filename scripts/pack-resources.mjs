/**
 * The desktop installer carries its optional model packs as Tauri bundle resources, not inside the app's web files.
 *
 * Tauri embeds the built `dist/` inside the executable (brotli-compressed), so a pack file in `dist/models` was unpacked
 * in memory on every read, on top of the copy inside the program, and a universal macOS installer held one copy per
 * architecture. Instead the desktop build:
 *  1. stages each carried pack file into src-tauri/model-packs/ (`stagePackResources`, from scripts/desktop-packs.mjs),
 *     which src-tauri/tauri.conf.json `bundle.resources` installs as `<resources>/models/<file>`, with each carried pack's
 *     licence and notice files (models/desktop-packs.json `notices`) and docs/notices/THIRD-PARTY-MODELS.md beside them;
 *  2. strips every listed pack file from the built `dist/models` (`excludeResourcePacks`, a Vite plugin like
 *     scripts/red-model-files.mjs), only when VITE_PACKS_IN_RESOURCES=1, which only the desktop pack step sets;
 *  3. reads them at run time from the resources folder (src/providers/packResources.ts), checked by SHA-256 as before.
 * Web and phone builds do not set the flag, so they are unchanged.
 */
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The staging folder; `model-packs/*` in src-tauri/tauri.conf.json. Its README stays so the pattern always matches. */
export const PACK_RESOURCE_DIR = join(root, 'src-tauri', 'model-packs');
export const KEEP_FILES = new Set(['README.md']);

/** Every file models/desktop-packs.json lists. */
export function listedPackFiles(listText = readFileSync(join(root, 'models', 'desktop-packs.json'), 'utf8')) {
  return JSON.parse(listText).files.map((entry) => entry.file);
}

/** A hard link when the folders share a disk (no second copy), else a copy. */
function place(from, to) {
  rmSync(to, { force: true });
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to);
  }
}

/** The page of every model's licence and notice, installed with any carried pack. */
export const ALL_MODEL_NOTICES = 'docs/notices/THIRD-PARTY-MODELS.md';

/** Each pack's licence and notice files (repo-relative), from models/desktop-packs.json `notices`. */
export function readPackNotices(listText = readFileSync(join(root, 'models', 'desktop-packs.json'), 'utf8')) {
  const notices = JSON.parse(listText).notices ?? {};
  for (const [pack, paths] of Object.entries(notices)) {
    if (!Array.isArray(paths) || !paths.length || paths.some((path) => typeof path !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(path) || path.includes('..'))) {
      throw new Error(`models/desktop-packs.json notices for ${pack} must be a list of repo-relative file paths.`);
    }
  }
  return notices;
}

/**
 * The notice files to install beside the carried packs, by installed name: each carried pack's own (its licence must
 * travel with its weights: MIT asks for the copyright and permission notice, Apache-2.0 for a copy of the licence), plus
 * THIRD-PARTY-MODELS.md. A carried pack with none listed, a missing file or two files under one name stops the build.
 */
export function noticeFilesFor(bundledPacks, notices, packFiles = [], base = root) {
  const byName = new Map();
  if (!bundledPacks.length) return byName;
  for (const pack of bundledPacks) if (!notices[pack]?.length) throw new Error(`The ${pack} pack has no licence or notice files in models/desktop-packs.json "notices", so the installer cannot carry it.`);
  for (const path of [...new Set(bundledPacks.flatMap((pack) => notices[pack])), ALL_MODEL_NOTICES]) {
    const name = path.split('/').pop();
    const source = join(base, ...path.split('/'));
    if (!existsSync(source)) throw new Error(`${path} (a model licence or notice) does not exist.`);
    if (KEEP_FILES.has(name) || packFiles.includes(name) || (byName.has(name) && byName.get(name) !== source)) throw new Error(`Two installer model files would be named ${name}.`);
    byName.set(name, source);
  }
  return byName;
}

/**
 * Make `to` hold exactly the files of the carried packs, their licence and notice files (`notices`, see noticeFilesFor)
 * and its README: each placed from `from`, any other file removed, so an installer never carries a pack file left over
 * from an earlier build. Returns what it did.
 */
export function stagePackResources(entries, bundledPacks, from, to = PACK_RESOURCE_DIR, notices = readPackNotices(), base = root) {
  const carried = new Set(bundledPacks);
  const wanted = entries.filter((entry) => carried.has(entry.pack));
  const noticeFiles = noticeFilesFor(bundledPacks, notices, entries.map((entry) => entry.file), base);
  mkdirSync(to, { recursive: true });
  const staged = [];
  for (const entry of wanted) {
    const source = join(from, entry.file);
    if (!existsSync(source)) throw new Error(`${entry.file} is not in ${from}, so it cannot go into the installer resources.`);
    if (statSync(source).size !== entry.bytes) throw new Error(`${entry.file} in ${from} is not ${entry.bytes} bytes.`);
    place(source, join(to, entry.file));
    staged.push(entry.file);
  }
  // Copied, not linked: they are small, and a hard link would let a later edit of the staged copy change the repo file.
  for (const [name, source] of noticeFiles) {
    rmSync(join(to, name), { force: true });
    copyFileSync(source, join(to, name));
    staged.push(name);
  }
  const keep = new Set([...KEEP_FILES, ...staged]);
  const removed = [];
  for (const name of readdirSync(to)) {
    if (!keep.has(name)) { rmSync(join(to, name), { recursive: true, force: true }); removed.push(name); }
  }
  return { staged, removed };
}

/** Remove every listed pack file from a built `models/` folder; returns the names removed. */
export function removeResourcePacks(distDir, files = listedPackFiles()) {
  const removed = [];
  for (const file of files) {
    const path = join(distDir, 'models', file);
    if (existsSync(path)) { rmSync(path, { force: true }); removed.push(file); }
  }
  return removed;
}

/** Vite plugin: on a desktop build whose packs are installer resources, leave them out of the embedded web files. */
export const excludeResourcePacks = (outDir = 'dist', env = process.env) => ({
  name: 'kestrel-exclude-resource-packs',
  apply: 'build',
  closeBundle() {
    if (env.VITE_PACKS_IN_RESOURCES !== '1') return;
    const removed = removeResourcePacks(outDir);
    if (removed.length) console.log(`Model packs go in the installer resources, not the app's web files: left out ${removed.join(', ')}`);
  },
});
