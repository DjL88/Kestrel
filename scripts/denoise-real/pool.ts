import { Worker } from 'node:worker_threads';
import type { TileRunner, TileTask } from '../../src/core/ownDenoiseImage';

/** A small pool of worker threads for the own denoise's tiles (Node). `run` is a `TileRunner`; `close` ends the threads. */
export function createTilePool(threads: number): { run: TileRunner; close: () => Promise<void> } {
  const workers = Array.from({ length: threads }, () => new Worker(new URL('./poolWorker.ts', import.meta.url), { execArgv: process.execArgv }));
  const idle = [...workers], waiting: ((w: Worker) => void)[] = [];
  const take = () => new Promise<Worker>(res => { const w = idle.pop(); if (w) res(w); else waiting.push(res); });
  const give = (w: Worker) => { const n = waiting.shift(); if (n) n(w); else idle.push(w); };
  const run = async (task: TileTask) => {
    const w = await take();
    try {
      return await new Promise<Uint16Array>((resolve, reject) => {
        w.once('message', (out: Uint16Array) => resolve(out));
        w.once('error', reject);
        w.postMessage(task, [task.src.buffer as ArrayBuffer]);
      });
    } finally { w.removeAllListeners('message'); w.removeAllListeners('error'); give(w); }
  };
  return { run, close: async () => { await Promise.all(workers.map(w => w.terminate())); } };
}
