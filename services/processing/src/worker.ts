/**
 * One worker of the service's pool (pool.ts): it processes one photo at a time, in its own thread, with its own
 * developer. The photo arrives transferred (not copied) and leaves as the new file, transferred back.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { NativeDeveloper, ProcessingRefusal, WasmDeveloper, type Developer } from './develop';
import { processOriginal } from './render';
import type { ProcessingRequestHeader } from '../../../src/core/processingWire';

export interface WorkerSetup { native: string | null; threads: number; wasmPath: string | null }
export interface WorkerTask { id: number; header: ProcessingRequestHeader | null; original: Uint8Array; stage?: 'develop-half' }
export type WorkerAnswer =
  | { id: number; ok: true; stage: 'develop-half'; picture: Uint8Array; fullSize: { width: number; height: number } | null; ms: number }
  | { id: number; ok: true; bytes: Uint8Array; contentType: string; facts: import('../../../src/core/processingWire').ProcessingResultFacts; ms: number }
  | { id: number; ok: false; code: string; message: string; status: number };

const setup = workerData as WorkerSetup;
const wasmModule = setup.wasmPath ? new WebAssembly.Module(readFileSync(setup.wasmPath)) : null;
const developer: Developer = setup.native ? new NativeDeveloper(setup.native, setup.threads) : new WasmDeveloper(wasmModule!);
// The half-size develop (edit previews) is the web app's own WebAssembly, so its bytes are the device's exactly.
let halfDeveloper: WasmDeveloper | null = developer instanceof WasmDeveloper ? developer : null;

parentPort?.on('message', async (task: WorkerTask) => {
  const started = performance.now();
  try {
    if (task.stage === 'develop-half') {
      halfDeveloper ??= wasmModule ? new WasmDeveloper(wasmModule) : null;
      if (!halfDeveloper) throw new ProcessingRefusal('NOT_OFFERED', 'This service does not make edit previews.', 404);
      const half = await halfDeveloper.develop16Half(task.original);
      const answer: WorkerAnswer = { id: task.id, ok: true, stage: 'develop-half', picture: half.picture, fullSize: half.fullSize, ms: performance.now() - started };
      parentPort?.postMessage(answer, [half.picture.buffer as ArrayBuffer]);
      return;
    }
    const done = await processOriginal(task.header!, task.original, developer);
    const bytes = done.bytes.byteOffset === 0 && done.bytes.byteLength === done.bytes.buffer.byteLength ? done.bytes : done.bytes.slice();
    const answer: WorkerAnswer = { id: task.id, ok: true, bytes, contentType: done.contentType, facts: done.facts, ms: performance.now() - started };
    parentPort?.postMessage(answer, [bytes.buffer as ArrayBuffer]);
  } catch (error) {
    const refusal = error instanceof ProcessingRefusal ? error : new ProcessingRefusal('FAILED', 'The service could not process this photo.', 500);
    parentPort?.postMessage({ id: task.id, ok: false, code: refusal.code, message: refusal.message, status: refusal.status } satisfies WorkerAnswer);
  }
});
