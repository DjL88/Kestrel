/**
 * The binary messages between the app and the desktop app's native model sessions (src-tauri/src/native_models.rs,
 * crates/kestrel-vision/src/session.rs): a little-endian u32 header length, a JSON header, then little-endian tensor
 * bytes one after another. Float32 and int64 go in; float32 comes back. Pure, unit-tested in nativeModelWire.test.ts.
 */
import type { ModelInput, ModelTensor } from './modelSessionProtocol';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function withHeader(header: unknown, parts: readonly Uint8Array[]): Uint8Array {
  const head = encoder.encode(JSON.stringify(header));
  const total = 4 + head.length + parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let at = 4 + head.length;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

const bytesOf = (data: Float32Array | BigInt64Array): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

/**
 * An input the native side already holds: output `output` of an earlier run kept under `kept` (a photo's SAM 2.1
 * reading), so it does not cross again with every tap.
 */
export interface KeptRef { kept: string; output: string }
export type NativeInput = ModelInput | KeptRef;
export const isKeptRef = (input: NativeInput): input is KeptRef => typeof (input as KeptRef).kept === 'string';

/**
 * One run of session `session`: its inputs in order (bytes, or a reference to a kept output), the outputs the caller
 * reads (all when absent), and the outputs to keep on the native side under a key for later runs.
 */
export function encodeRunRequest(session: number, feeds: Record<string, NativeInput>, outputs?: readonly string[],
  keep?: { key: string; outputs: readonly string[] }): Uint8Array {
  const entries = Object.entries(feeds);
  const inputs = entries.map(([name, input]) => (isKeptRef(input)
    ? { name, kept: input.kept, output: input.output }
    : { name, type: input.data instanceof BigInt64Array ? 'i64' : 'f32', dims: [...input.dims] }));
  const parts = entries.flatMap(([, input]) => (isKeptRef(input) ? [] : [bytesOf(input.data)]));
  return withHeader({ session, inputs, ...(outputs ? { outputs: [...outputs] } : {}), ...(keep ? { keep: { key: keep.key, outputs: [...keep.outputs] } } : {}) }, parts);
}

/** One checked model file for a graph's folder (the native side checks it against its pin again). */
export function encodePutRequest(graphSha256: string, name: string, sha256: string, bytes: Uint8Array): Uint8Array {
  return withHeader({ graphSha256, name, sha256 }, [bytes]);
}

/** A run's answer: its outputs (float32) and how long the run took. Throws on anything malformed. */
export function decodeRunAnswer(answer: ArrayBuffer | Uint8Array): { runMs: number | null; outputs: Record<string, ModelTensor> } {
  const bytes = answer instanceof Uint8Array ? answer : new Uint8Array(answer);
  if (bytes.byteLength < 4) throw new Error('The model answered nothing.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(0, true);
  if (4 + headerLength > bytes.byteLength) throw new Error('The model answer was cut short.');
  const header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + headerLength))) as { runMs?: unknown; outputs?: { name?: unknown; dims?: unknown }[] };
  let at = 4 + headerLength;
  const outputs: Record<string, ModelTensor> = {};
  for (const output of header.outputs ?? []) {
    const dims = Array.isArray(output.dims) && output.dims.every((d) => Number.isInteger(d) && d >= 0) ? (output.dims as number[]) : null;
    if (typeof output.name !== 'string' || !dims) throw new Error('The model answer was malformed.');
    const count = dims.reduce((a, b) => a * b, 1);
    const end = at + count * 4;
    if (end > bytes.byteLength) throw new Error('The model answer was cut short.');
    // Copied out, so it does not keep the whole answer alive and is aligned for Float32Array.
    outputs[output.name] = { data: new Float32Array(bytes.slice(at, end).buffer), dims };
    at = end;
  }
  if (at !== bytes.byteLength) throw new Error('The model answer had unexpected bytes.');
  const runMs = typeof header.runMs === 'number' && Number.isFinite(header.runMs) && header.runMs >= 0 ? header.runMs : null;
  return { runMs, outputs };
}
