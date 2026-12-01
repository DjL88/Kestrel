/**
 * Read a model pack file the desktop installer carries as a resource (src-tauri/tauri.conf.json bundle.resources maps
 * src-tauri/model-packs/* to `models/`). Reading it from disk means the app's executable no longer embeds the packs, so a
 * 608 MB model is not brotli-unpacked from inside the program on every read, and a universal macOS installer holds one
 * copy instead of one per architecture. The caller (src/providers/optionalModels.ts) still checks size and SHA-256.
 *
 * Desktop only: the read-only scope is in src-tauri/capabilities/desktop.json (`$RESOURCE/models/*`).
 */
export const PACK_RESOURCE_FOLDER = 'models';

/** The parts of @tauri-apps/plugin-fs this needs, so a test can stand in for it. */
export interface PackResourceFs {
  readFile(path: string, options: { baseDir: number }): Promise<Uint8Array>;
  BaseDirectory: { Resource: number };
}

const loadFs = async (): Promise<PackResourceFs> => (await import('@tauri-apps/plugin-fs')) as unknown as PackResourceFs;

/** A pack file name is one plain name, never a path, so a read cannot leave the models folder. */
export const isPlainPackFileName = (file: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(file) && !file.includes('..');

export async function readPackResource(file: string, fs: () => Promise<PackResourceFs> = loadFs): Promise<Uint8Array> {
  if (!isPlainPackFileName(file)) throw new Error(`${file} is not a model file name.`);
  const { readFile, BaseDirectory } = await fs();
  return readFile(`${PACK_RESOURCE_FOLDER}/${file}`, { baseDir: BaseDirectory.Resource });
}
