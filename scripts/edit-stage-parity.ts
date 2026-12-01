/**
 * Parity and speed of the Rust edit stage (crates/kestrel-edit) against today's TypeScript stage (`editStageRgb16`).
 *
 *   node --import tsx scripts/edit-stage-parity.ts fixtures
 *       Rewrites crates/kestrel-edit/tests/fixtures from the TypeScript stage (synthetic pictures only). Run it when the
 *       TypeScript stage changes on purpose; `cargo test` in crates/kestrel-edit then says whether Rust still agrees.
 *
 *   node --max-old-space-size=8192 --import tsx scripts/edit-stage-parity.ts measure <picture.rgb16> [--edge 2560] [--skip-ts] [--wasm <file.wasm>]
 *       Times the TypeScript stage (one thread), the native Rust stage (examples/stage_file, every core) and the WebAssembly
 *       build (one thread) on one 16-bit picture (`develop_full16` output), and reports the largest difference in 16-bit
 *       steps and how many samples differ. Keep pictures and outputs out of Git.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { editStageRgb16, parseRgb16, shrinkRgb16, type Rgb16Image } from '../src/core/master16';
import { STAGE_CASES, edit, pickRows, syntheticRgb16 } from '../src/core/editStageFixture';
import { stageRecipe } from '../src/core/editStageRecipe';
import type { PhotoEdit } from '../src/core/photoEdits';
import { createWasiShim } from '../src/providers/wasiShim';

const FIXTURES = 'crates/kestrel-edit/tests/fixtures';
const le16 = (a: Uint16Array) => { const b = Buffer.alloc(a.length * 2); for (let i = 0; i < a.length; i++) b.writeUInt16LE(a[i], i * 2); return b; };

function writeFixtures() {
  mkdirSync(FIXTURES, { recursive: true });
  for (const c of STAGE_CASES) {
    const image = syntheticRgb16(c.width, c.height, c.seed);
    const t = performance.now();
    editStageRgb16(image, c.edit, c.lensCentre);
    const ms = performance.now() - t;
    writeFileSync(join(FIXTURES, `${c.name}.json`), JSON.stringify({ width: c.width, height: c.height, seed: c.seed, rows: c.rows ?? null, recipe: stageRecipe(c.edit, c.lensCentre) }, null, 1) + '\n');
    writeFileSync(join(FIXTURES, `${c.name}.bin`), le16(pickRows(image, c.rows)));
    console.log(`${c.name}: ${c.width} x ${c.height}, ${Math.round(ms)} ms`);
  }
}

/** The edit measured on real pictures: every part of the stage on, at everyday strengths. */
const MEASURE_EDIT: PhotoEdit = edit({
  denoiseOwn: 1, denoise: 0.6, denoiseLuminance: 0.4,
  lens: { distortion: 0.2, vignetting: 0.3 }, lateralCa: { red: 0.3, blue: -0.2 }, defringe: { purple: 0.5, green: 0.3 },
  heal: [{ id: 'a', x: 0.3, y: 0.4, sx: 0.4, sy: 0.42, r: 0.02, mode: 'heal' }, { id: 'b', x: 0.7, y: 0.6, sx: 0.66, sy: 0.55, r: 0.015, mode: 'clone' }],
});

const toBytes = (image: Rgb16Image) => {
  const out = Buffer.alloc(8 + image.data.length * 2);
  out.writeUInt32LE(image.width, 0); out.writeUInt32LE(image.height, 4);
  for (let i = 0; i < image.data.length; i++) out.writeUInt16LE(image.data[i], 8 + i * 2);
  return out;
};

function compare(a: Uint16Array, b: Uint16Array) {
  let max = 0, differ = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) { differ++; if (d > max) max = d; } }
  return { maxDiff: max, samplesDiffering: differ, samples: a.length };
}

async function wasmStage(path: string, input: Buffer, recipe: string) {
  const shim = createWasiShim();
  const { instance } = await WebAssembly.instantiate(readFileSync(path), shim.imports as unknown as WebAssembly.Imports);
  const ex = instance.exports as unknown as { memory: WebAssembly.Memory; ke_alloc(n: number): number; ke_free(p: number, n: number): void; ke_stage(p: number, n: number, rp: number, rn: number): number; ke_result_pointer(): number; ke_result_len(): number };
  shim.attach(ex.memory);
  const put = (bytes: Uint8Array) => { const p = ex.ke_alloc(bytes.length); new Uint8Array(ex.memory.buffer, p, bytes.length).set(bytes); return p; };
  const r = new TextEncoder().encode(recipe);
  const t = performance.now();
  const ip = put(input), rp = put(r);
  const status = ex.ke_stage(ip, input.length, rp, r.length);
  const out = new Uint8Array(ex.memory.buffer, ex.ke_result_pointer(), ex.ke_result_len()).slice();
  const ms = performance.now() - t;
  if (status !== 0) throw new Error(new TextDecoder().decode(out));
  return { ms, picture: parseRgb16(out.buffer) };
}

async function measure(file: string, edge: number | null, skipTs: boolean, wasm: string | null) {
  const buf = readFileSync(file);
  let image = parseRgb16(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  if (edge) image = shrinkRgb16(image, edge);
  const label = `${image.width} x ${image.height}`;
  const work = join(tmpdir(), 'kestrel-edit-stage-parity');
  mkdirSync(work, { recursive: true });
  const input = join(work, 'input.rgb16'), recipePath = join(work, 'recipe.json'), native = join(work, 'native.rgb16');
  writeFileSync(input, toBytes(image));
  const recipe = JSON.stringify(stageRecipe(MEASURE_EDIT));
  writeFileSync(recipePath, recipe);
  const results: Record<string, unknown> = { picture: label };
  let ts: Rgb16Image | null = null;
  if (!skipTs) {
    ts = { ...image, data: image.data.slice() };
    const t = performance.now();
    editStageRgb16(ts, MEASURE_EDIT);
    results.typescriptMs = Math.round(performance.now() - t);
  }
  const report = execFileSync('cargo', ['run', '-q', '-j', '4', '--release', '--manifest-path', 'crates/kestrel-edit/Cargo.toml', '--example', 'stage_file', '--', input, recipePath, native], { encoding: 'utf8' });
  results.native = JSON.parse(report);
  const nb = readFileSync(native);
  const nativePicture = parseRgb16(nb.buffer.slice(nb.byteOffset, nb.byteOffset + nb.byteLength));
  if (ts) results.nativeVsTypescript = compare(ts.data, nativePicture.data);
  if (wasm && existsSync(wasm)) {
    const w = await wasmStage(wasm, toBytes(image), recipe);
    results.wasmMs = Math.round(w.ms);
    results.wasmVsNative = compare(w.picture.data, nativePicture.data);
    if (ts) results.wasmVsTypescript = compare(ts.data, w.picture.data);
  }
  console.log(JSON.stringify(results));
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'fixtures') writeFixtures();
else if (mode === 'measure' && rest[0]) {
  const at = (flag: string) => { const i = rest.indexOf(flag); return i >= 0 ? rest[i + 1] : null; };
  await measure(rest[0], at('--edge') ? Number(at('--edge')) : null, rest.includes('--skip-ts'), at('--wasm'));
} else {
  console.error('usage: edit-stage-parity.ts fixtures | measure <picture.rgb16> [--edge 2560] [--skip-ts] [--wasm <file.wasm>]');
  process.exit(2);
}
