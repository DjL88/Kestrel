/**
 * The desktop installer carries its optional model packs as Tauri bundle resources, not inside the app's web files.
 *
 * Tauri embeds the built `dist/` inside the executable (brotli-compressed), so a pack file in `dist/models` was unpacked
 * in memory on every read, on top of the copy inside the program, and a universal macOS installer held one copy per
 * architecture. Instead the desktop build:
 *  1. stages each carried pack file into src-tauri/model-packs/ (`stagePackResources`, from scripts/desktop-packs.mjs),
 *     which src-tauri/tauri.conf.json `bundle.resources` installs as `<resources>/models/<file>`;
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

/**
 * Make `to` hold exactly the files of the carried packs (plus its README): each placed from `from`, any other file
 * removed, so an installer never carries a pack file left over from an earlier build. Returns what it did.
 */
export function stagePackResources(entries, bundledPacks, from, to = PACK_RESOURCE_DIR) {
  const carried = new Set(bundledPacks);
  const wanted = entries.filter((entry) => carried.has(entry.pack));
  mkdirSync(to, { recursive: true });
  const staged = [];
  for (const entry of wanted) {
    const source = join(from, entry.file);
    if (!existsSync(source)) throw new Error(`${entry.file} is not in ${from}, so it cannot go into the installer resources.`);
    if (statSync(source).size !== entry.bytes) throw new Error(`${entry.file} in ${from} is not ${entry.bytes} bytes.`);
    place(source, join(to, entry.file));
    staged.push(entry.file);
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
