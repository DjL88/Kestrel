import { parseRgb16, type Rgb16Image } from '../core/master16';
import type { PhotoEdit } from '../core/photoEdits';
import { stageIsIdentity, stageRecipe, type StageRecipe } from '../core/editStageRecipe';
import { hasNativeRaw } from './desktopShell';
import { createWasiShim, wasmSimdSupported } from './wasiShim';

/**
 * The Rust edit stage (crates/kestrel-edit): what `editStageRgb16` does (lens, fringes, healing, own denoise, colour and
 * luminance noise), on every core in the desktop app (Tauri command `edit_stage_rgb16`) and on one thread in WebAssembly
 * elsewhere (src/assets/wasm/kestrel_edit.wasm, `npm run edit:wasm`). The same samples as the TypeScript within 1 in
 * 65535 (crates/kestrel-edit/tests/parity.rs, scripts/edit-stage-parity.ts).
 *
 * Off by default: flag 'rust-stage'. Nothing in the engine calls this yet; the switch comes after the V3 preview work lands.
 * Platform differences stay here: the native command on desktop, the WebAssembly build everywhere else.
 */
export const RUST_STAGE_FLAG = 'rust-stage';
const FLAG_KEY = `kestrel.flag.${RUST_STAGE_FLAG}`;

/** Whether this device has turned the Rust stage on (local setting, 'on'). Off when unset or storage is unavailable. */
export function rustStageEnabled(storage: Pick<Storage, 'getItem'> | null = typeof localStorage === 'undefined' ? null : localStorage): boolean {
  try { return storage?.getItem(FLAG_KEY) === 'on'; } catch { return false; }
}

/** A view of the picture, in its pixels: the stage for a 100% view computes only what is under it. */
export interface StageRect { x: number; y: number; w: number; h: number }

/** The picture in the decoder's layout (`kestrel_raw::rgb16_bytes`): width, height (u32 LE), then the samples (u16 LE). */
export function rgb16Bytes(image: Rgb16Image): Uint8Array {
  const out = new Uint8Array(8 + image.data.length * 2), view = new DataView(out.buffer);
  view.setUint32(0, image.width, true);
  view.setUint32(4, image.height, true);
  const little = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
  if (little) out.set(new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength), 8);
  else for (let i = 0; i < image.data.length; i++) view.setUint16(8 + i * 2, image.data[i], true);
  return out;
}

/** The native command's body: header length (u32 LE), the JSON header `{recipe, rect}`, then the picture. */
export function stageRequest(recipe: StageRecipe, rect: StageRect | null, image: Rgb16Image): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify({ recipe, rect }));
  const picture = rgb16Bytes(image);
  const out = new Uint8Array(4 + header.length + picture.length);
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  out.set(picture, 4 + header.length);
  return out;
}

interface EditExports {
  memory: WebAssembly.Memory;
  ke_alloc(len: number): number;
  ke_free(pointer: number, len: number): void;
  ke_stage(picture: number, pictureLen: number, recipe: number, recipeLen: number): number;
  ke_stage_region(picture: number, pictureLen: number, recipe: number, recipeLen: number, x: number, y: number, w: number, h: number): number;
  ke_result_pointer(): number;
  ke_result_len(): number;
}

export interface EditWasm {
  /** The whole stage, or only `rect` of it. Throws a plain message. */
  stage(recipe: StageRecipe, image: Rgb16Image, rect?: StageRect | null): Rgb16Image;
}

/** Instantiate the stage from its compiled module. Works in a Web Worker and in Node (for tests). */
export async function instantiateEditWasm(module: WebAssembly.Module): Promise<EditWasm> {
  const shim = createWasiShim();
  const instance = await WebAssembly.instantiate(module, shim.imports as unknown as WebAssembly.Imports);
  const ex = instance.exports as unknown as EditExports;
  shim.attach(ex.memory);
  return {
    stage(recipe, image, rect) {
      const picture = rgb16Bytes(image), json = new TextEncoder().encode(JSON.stringify(recipe));
      const p = ex.ke_alloc(picture.length), r = ex.ke_alloc(json.length);
      let status: number;
      try {
        new Uint8Array(ex.memory.buffer, p, picture.length).set(picture);
        new Uint8Array(ex.memory.buffer, r, json.length).set(json);
        status = rect ? ex.ke_stage_region(p, picture.length, r, json.length, rect.x, rect.y, rect.w, rect.h) : ex.ke_stage(p, picture.length, r, json.length);
      } catch (error) {
        throw new Error('This device ran out of room to edit this photo.', { cause: error });
      } finally {
        ex.ke_free(p, picture.length);
        ex.ke_free(r, json.length);
      }
      const out = new Uint8Array(ex.memory.buffer, ex.ke_result_pointer(), ex.ke_result_len()).slice();
      if (status !== 0) throw new Error(new TextDecoder().decode(out) || 'The edit could not be made.');
      return parseRgb16(out.buffer, true);
    },
  };
}

const assets: Record<string, string> = (() => {
  // Vite replaces this call at build time. Outside Vite (unit tests under Node) it doesn't exist: no binary there.
  try {
    return import.meta.glob('../assets/wasm/*.wasm', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
  } catch {
    return {};
  }
})();
const wasmUrl = assets['../assets/wasm/kestrel_edit.wasm'] ?? null;
let compiled: Promise<WebAssembly.Module> | null = null;

async function webStage(): Promise<EditWasm> {
  if (!wasmUrl || typeof WebAssembly === 'undefined') throw new Error('This build cannot run the Rust edit stage in the browser.');
  if (!wasmSimdSupported()) throw new Error('This browser is too old for the Rust edit stage (it needs WebAssembly SIMD).');
  compiled ??= fetch(new URL(wasmUrl, location.href).href).then(async (response) => {
    if (!response.ok) throw new Error('The Rust edit stage could not be loaded.');
    return WebAssembly.compile(await response.arrayBuffer());
  }).catch((error) => { compiled = null; throw error; });
  // A fresh instance each time: WebAssembly memory never shrinks, and a 45 MP stage needs about a gigabyte.
  return instantiateEditWasm(await compiled);
}

/**
 * `editStageRgb16(image, edit, lens)` through the Rust stage: a new picture (the input is only read), or only `rect` of
 * it. Native in the desktop app, WebAssembly elsewhere. Rejects with a plain message; the caller keeps the TypeScript
 * stage as its fallback.
 */
export async function editStageRust(image: Rgb16Image, edit: PhotoEdit, lens?: { x: number; y: number; r?: number }, rect: StageRect | null = null): Promise<Rgb16Image> {
  const recipe = stageRecipe(edit, lens);
  if (stageIsIdentity(recipe) && !rect) return { ...image, data: image.data.slice() };
  if (hasNativeRaw()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const result = await invoke<ArrayBuffer>('edit_stage_rgb16', stageRequest(recipe, rect, image));
    return parseRgb16(result, true);
  }
  return (await webStage()).stage(recipe, image, rect);
}
