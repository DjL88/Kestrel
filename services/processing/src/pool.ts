/**
 * The service's workers: as many photos at once as its CPUs and memory allow, never more.
 *
 *   concurrency = min(CPUs, floor(memory budget / memory per job))       (at least 1)
 *
 * With the native develop, each develop also spreads over the CPUs; its threads are divided between the workers so
 * the jobs share the machine instead of fighting over it. A worker that dies is replaced; its photo is answered with a
 * plain refusal, never left waiting.
 */
import { Worker } from 'node:worker_threads';
import { availableParallelism, totalmem } from 'node:os';
import { ProcessingRefusal, type HalfPicture } from './develop';
import type { ProcessedFile } from './render';
import type { WorkerAnswer, WorkerSetup, WorkerTask } from './worker';
import type { ProcessingRequestHeader } from '../../../src/core/processingWire';

/** About what one full-size job of a 45 MP RAW holds at its peak: original, 16-bit picture, edit copies and the file. */
export const DEFAULT_JOB_MEMORY_BYTES = 1_500_000_000;

export function poolSize(options: { cpus?: number; memoryBytes?: number; jobMemoryBytes?: number; max?: number } = {}): number {
  const cpus = Math.max(1, options.cpus ?? availableParallelism());
  const memory = options.memoryBytes ?? totalmem() * 0.75;
  const perJob = Math.max(1, options.jobMemoryBytes ?? DEFAULT_JOB_MEMORY_BYTES);
  const byMemory = Math.max(1, Math.floor(memory / perJob));
  return Math.max(1, Math.min(cpus, byMemory, options.max ?? Infinity));
}

interface Waiting { task: WorkerTask; resolve: (file: ProcessedFile | HalfPicture) => void; reject: (error: Error) => void }
interface Slot { worker: Worker; busy: Waiting | null }

export class ProcessingPool {
  private readonly slots: Slot[] = [];
  private readonly queue: Waiting[] = [];
  private nextId = 0;
  private closed = false;
  /** Smoothed milliseconds per megapixel of the jobs done so far (for `/v1/about`). */
  msPerMegapixel: number | null = null;
  /** The same for the half-size develop (edit previews), per megapixel of the full sensor; it runs in WebAssembly. */
  halfMsPerMegapixel: number | null = null;

  constructor(readonly size: number, private readonly setup: WorkerSetup) {
    for (let i = 0; i < size; i += 1) this.slots.push(this.spawn());
  }

  get busy(): number { return this.slots.filter((slot) => slot.busy).length + this.queue.length; }

  private spawn(): Slot {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { workerData: this.setup, execArgv: ['--import', 'tsx'] });
    const slot: Slot = { worker, busy: null };
    worker.on('message', (answer: WorkerAnswer) => {
      const job = slot.busy;
      slot.busy = null;
      if (job && answer.id === job.task.id) {
        if (answer.ok && 'stage' in answer) {
          const mp = answer.fullSize ? (answer.fullSize.width * answer.fullSize.height) / 1e6 : 0;
          if (mp > 0) { const rate = answer.ms / mp; this.halfMsPerMegapixel = this.halfMsPerMegapixel === null ? rate : this.halfMsPerMegapixel * 0.7 + rate * 0.3; }
          job.resolve({ picture: answer.picture, fullSize: answer.fullSize });
        } else if (answer.ok) {
          const mp = (answer.facts.width * answer.facts.height) / 1e6;
          if (mp > 0) { const rate = answer.ms / mp; this.msPerMegapixel = this.msPerMegapixel === null ? rate : this.msPerMegapixel * 0.7 + rate * 0.3; }
          job.resolve({ bytes: answer.bytes, contentType: answer.contentType, facts: answer.facts });
        } else job.reject(new ProcessingRefusal(answer.code, answer.message, answer.status));
      }
      this.pump();
    });
    worker.on('error', () => undefined);
    worker.on('exit', () => {
      const job = slot.busy;
      slot.busy = null;
      job?.reject(new ProcessingRefusal('FAILED', 'The service could not process this photo.', 500));
      if (this.closed) return;
      const index = this.slots.indexOf(slot);
      if (index >= 0) this.slots[index] = this.spawn();
      this.pump();
    });
    return slot;
  }

  private pump() {
    for (const slot of this.slots) {
      if (slot.busy || !this.queue.length) continue;
      const job = this.queue.shift()!;
      slot.busy = job;
      const original = job.task.original;
      const whole = original.byteOffset === 0 && original.byteLength === original.buffer.byteLength;
      slot.worker.postMessage(job.task, whole ? [original.buffer as ArrayBuffer] : []);
    }
  }

  /** One photo; the original is handed over (transferred) and must not be used by the caller afterwards. */
  run(header: ProcessingRequestHeader, original: Uint8Array): Promise<ProcessedFile> {
    return this.queueTask({ header, original }) as Promise<ProcessedFile>;
  }

  /** The half-size develop of one RAW (edit previews), in the same workers and queue as every other job. */
  developHalf(original: Uint8Array): Promise<HalfPicture> {
    return this.queueTask({ header: null, original, stage: 'develop-half' }) as Promise<HalfPicture>;
  }

  private queueTask(task: Omit<WorkerTask, 'id'>): Promise<ProcessedFile | HalfPicture> {
    if (this.closed) return Promise.reject(new ProcessingRefusal('BUSY', 'The service is stopping.', 503));
    return new Promise((resolve, reject) => {
      this.queue.push({ task: { id: (this.nextId += 1), ...task }, resolve, reject });
      this.pump();
    });
  }

  async close() {
    this.closed = true;
    for (const job of this.queue.splice(0)) job.reject(new ProcessingRefusal('BUSY', 'The service is stopping.', 503));
    await Promise.all(this.slots.map((slot) => slot.worker.terminate()));
  }
}
