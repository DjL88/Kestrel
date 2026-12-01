/**
 * Saved JPEGs on this device, the same file on every platform and in the processing service.
 *
 * The encoder is InFlight's own (crates/kestrel-raw/src/jpeg_encode.rs): here, the WebAssembly build of it, compiled
 * once per worker (about 2 s for 45 MP on one thread, against 3.6 s or more in JavaScript); natively in the service
 * (`inflight-jpeg`, under a second). Where the WebAssembly can't run (no WebAssembly SIMD, an old binary, a checkout
 * without the binary), src/core/jpegEncode.ts gives the very same bytes, only more slowly. Never the browser's own
 * encoder, which differs between browsers.
 */
import { encodeJpeg, jpegQualityPercent } from '../../core/jpegEncode';
import { rgb16ToRgba, type Rgb16Image } from '../../core/master16';
import { tagSrgbJpegBytes } from '../../core/iccEmbed';
import { instantiateRawWasm, wasmSimdSupported, type RawWasm } from '../../providers/wasiShim';

const assets: Record<string, string> = (() => {
  // Vite replaces this at build time; outside Vite (unit tests under Node) there is no binary and the JS encoder runs.
  try {
    return import.meta.glob('../../assets/wasm/*.wasm', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
  } catch {
    return {};
  }
})();
const wasmUrl = assets['../../assets/wasm/kestrel_raw.wasm'] ?? null;

/** After a big picture, the instance is let go so its memory is given back (WebAssembly memory never shrinks). */
const RECYCLE_ABOVE_BYTES = 256 * 1024 * 1024;

let compiled: Promise<WebAssembly.Module | null> | null = null;
let instance: RawWasm | null = null;

async function encoder(): Promise<RawWasm | null> {
  if (instance) return instance;
  if (!wasmUrl || typeof WebAssembly === 'undefined' || !wasmSimdSupported()) return null;
  compiled ??= fetch(new URL(wasmUrl, self.location.href).href)
    .then(async (response) => (response.ok ? WebAssembly.compile(await response.arrayBuffer()) : null))
    .catch(() => null);
  const module = await compiled;
  if (!module) return null;
  instance = await instantiateRawWasm(module);
  return instance;
}

/** InFlight's JPEG of a 16-bit picture at quality 0.5..1. */
export async function encodeSavedJpeg(picture: Rgb16Image, quality: number): Promise<Blob> {
  const percent = jpegQualityPercent(quality);
  let bytes: Uint8Array | null = null;
  try {
    const raw = await encoder();
    bytes = raw ? raw.encodeJpegRgb16(picture, percent) : null;
    if (raw && raw.memoryBytes() > RECYCLE_ABOVE_BYTES) instance = null;
  } catch {
    instance = null; // a failed module is never reused; the same bytes come from the JS encoder below
    bytes = null;
  }
  bytes ??= encodeJpeg({ width: picture.width, height: picture.height, data: rgb16ToRgba(picture) }, percent);
  // The encoders write no colour tag; the pixels are sRGB, so the file says so (P0.6), whichever encoder made it, as
  // the processing service's render.ts does: device and cloud files stay byte for byte the same.
  return new Blob([tagSrgbJpegBytes(bytes) as BlobPart], { type: 'image/jpeg' });
}
