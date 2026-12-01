import assert from 'node:assert/strict';
import test from 'node:test';
import { createOffThreadSession } from './offThreadSession.ts';
import { modelStat } from '../core/modelStats.ts';
import { ORT_SINGLE_THREAD } from '../core/ortThreads.ts';

/** A stand-in worker that answers like src/providers/modelSessionWorker.ts: doubles every input value. */
class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  terminated = false;
  received: unknown[] = [];
  transfers: unknown[][] = [];
  constructor(private readonly failInit = false, private readonly failRun = false) {}
  postMessage(message: { type: string; id?: number; model?: ArrayBuffer; feeds?: Record<string, { data: Float32Array; dims: number[] }> }, transfer: unknown[] = []) {
    this.received.push(message);
    this.transfers.push(transfer);
    queueMicrotask(() => {
      if (message.type === 'init') {
        this.onmessage?.({ data: this.failInit ? { type: 'error', message: 'bad model' } : { type: 'ready', loadMs: 12, inputNames: ['input'], outputNames: ['output'] } } as MessageEvent);
      } else if (this.failRun) {
        this.onmessage?.({ data: { type: 'error', id: message.id, message: 'run failed' } } as MessageEvent);
      } else {
        const input = message.feeds!.input;
        this.onmessage?.({ data: { type: 'result', id: message.id, runMs: 34, outputs: { output: { data: input.data.map((v) => v * 2), dims: input.dims } } } } as MessageEvent);
      }
    });
  }
  terminate() { this.terminated = true; }
}

test('a model runs in the worker, and the caller keeps its own bytes and inputs', async () => {
  const worker = new FakeWorker();
  const bytes = new Uint8Array([1, 2, 3]);
  const session = await createOffThreadSession('test-model', bytes, { startWorker: () => worker as unknown as Worker });
  assert.equal(session.where, 'worker');
  assert.deepEqual([...session.inputNames], ['input']);
  assert.equal(bytes.byteLength, 3, 'the model bytes are copied, not moved away from the caller');
  assert.notEqual(worker.transfers[0][0], bytes.buffer, 'a copy is what moves to the worker');
  const input = new Float32Array([1, 2, 3, 4]);
  const [a, b] = await Promise.all([
    session.run({ input: { data: input, dims: [1, 4] } }),
    session.run({ input: { data: new Float32Array([5]), dims: [1, 1] } }),
  ]);
  assert.deepEqual([...a.output.data], [2, 4, 6, 8]);
  assert.deepEqual([...b.output.data], [10], 'each answer goes to its own run');
  assert.equal(input.length, 4, 'the input is copied, not moved away from the caller');
  const stat = modelStat('test-model');
  assert.ok(stat, 'load and run times reach Settings → Models');
  assert.equal(stat.loadMs, 12);
  assert.deepEqual(stat.runsMs, [34, 34]);
});

test('a failed run is reported to that run only', async () => {
  const session = await createOffThreadSession('test-run-fail', new Uint8Array([1]), { startWorker: () => new FakeWorker(false, true) as unknown as Worker });
  await assert.rejects(session.run({ input: { data: new Float32Array([1]), dims: [1] } }), /run failed/);
});

test('a model that cannot start in a worker stops that worker and is tried on this thread', async () => {
  const worker = new FakeWorker(true);
  // On this thread the runtime then refuses three bytes that are not a model: the error comes from there, not the worker.
  await assert.rejects(createOffThreadSession('test-init-fail', new Uint8Array([1, 2, 3]), { startWorker: () => worker as unknown as Worker }), (error: Error) => !/bad model/.test(error.message));
  assert.equal(worker.terminated, true);
});

test('a worker that stops after loading refuses every later run at once and tells the provider to start afresh', async () => {
  const worker = new FakeWorker();
  let lost = 0;
  const session = await createOffThreadSession('test-crash', new Uint8Array([1]), { startWorker: () => worker as unknown as Worker, onLost: () => { lost += 1; } });
  // A run that never gets an answer, then the worker dies.
  const original = worker.postMessage.bind(worker);
  worker.postMessage = () => undefined;
  const hanging = session.run({ input: { data: new Float32Array([1]), dims: [1] } });
  worker.onerror?.({ message: 'out of memory' } as ErrorEvent);
  await assert.rejects(hanging, /out of memory/);
  worker.postMessage = original;
  await assert.rejects(session.run({ input: { data: new Float32Array([1]), dims: [1] } }), /out of memory/, 'refused at once, not left waiting');
  assert.equal(lost, 1);
  assert.equal(worker.terminated, true);
});

test('a malformed answer is refused, not passed off as a result', async () => {
  const worker = new FakeWorker();
  const session = await createOffThreadSession('test-malformed', new Uint8Array([1]), { startWorker: () => worker as unknown as Worker });
  worker.postMessage = (message: { type: string; id?: number }) => {
    queueMicrotask(() => worker.onmessage?.({ data: { type: 'result', id: message.id, runMs: 1, outputs: { output: { data: new Float32Array(2), dims: [1, 3] } } } } as MessageEvent));
  };
  await assert.rejects(session.run({ input: { data: new Float32Array([1]), dims: [1] } }), /unexpected result/);
});

test('int64 inputs cross to the worker as int64, and only the outputs the caller names are required', async () => {
  const worker = new FakeWorker();
  const sent: Array<{ feeds?: Record<string, { data: unknown }> }> = [];
  const session = await createOffThreadSession('test-int64', new Uint8Array([1]), {
    startWorker: () => worker as unknown as Worker, outputs: ['masks'],
  });
  // A decoder-like answer: the float output the caller reads, plus an extra output the worker left out.
  worker.postMessage = (message: { type: string; id?: number; feeds?: Record<string, { data: Float32Array | BigInt64Array }> }) => {
    sent.push(message);
    queueMicrotask(() => worker.onmessage?.({ data: { type: 'result', id: message.id, runMs: 5, outputs: { masks: { data: new Float32Array(4), dims: [2, 2] } } } } as MessageEvent));
  };
  const size = BigInt64Array.from([480n, 640n]);
  const out = await session.run({ points: { data: new Float32Array([1, 2]), dims: [1, 2] }, size: { data: size, dims: [2] } });
  assert.equal(out.masks.data.length, 4);
  assert.ok(sent[0].feeds!.size.data instanceof BigInt64Array, 'the size stays int64');
  assert.deepEqual([...size], [480n, 640n], 'the caller keeps its own array');
});

test('a model too heavy for the page is never run here: no worker means no session, not a fallback to this thread', async () => {
  const worker = new FakeWorker(true);
  await assert.rejects(createOffThreadSession('test-heavy', new Uint8Array([1]), { startWorker: () => worker as unknown as Worker, onThisThreadFallback: false }), /bad model/);
  assert.equal(worker.terminated, true);
  await assert.rejects(createOffThreadSession('test-heavy-none', new Uint8Array([1]), { startWorker: null, onThisThreadFallback: false }), /only run in the background/);
});

test('letting a model go ends its worker (its memory comes back), refuses later runs, and is not reported as a loss', async () => {
  const worker = new FakeWorker();
  let lost = 0;
  const session = await createOffThreadSession('test-release', new Uint8Array([1]), { startWorker: () => worker as unknown as Worker, onLost: () => { lost += 1; } });
  const answer = await session.run({ input: { data: new Float32Array([2]), dims: [1, 1] } });
  assert.deepEqual([...answer.output.data], [4]);
  session.release();
  assert.equal(worker.terminated, true);
  assert.equal(lost, 0);
  await assert.rejects(session.run({ input: { data: new Float32Array([1]), dims: [1, 1] } }), /let go/);
});

test('a large model handed over moves its own buffer to the worker: nothing is copied, so this thread never holds it twice', async () => {
  const worker = new FakeWorker();
  const bytes = new Uint8Array([1, 2, 3]);
  const weights = new Uint8Array([4, 5]);
  await createOffThreadSession('test-hand-over', bytes, {
    startWorker: () => worker as unknown as Worker, handOver: true, externalData: [{ path: 'w.onnx_data', data: weights }],
  });
  const init = worker.received[0] as { model: ArrayBuffer; externalData: Array<{ data: ArrayBuffer }> };
  assert.equal(init.model, bytes.buffer, 'the caller\'s own buffer is sent, not a copy');
  assert.equal(init.externalData[0].data, weights.buffer, 'the external weights are moved too');
  assert.deepEqual(worker.transfers[0], [bytes.buffer, weights.buffer], 'both are transferred, not cloned');
  // A view into a larger buffer is copied, so the rest of that buffer is never taken from the caller.
  const shared = new Uint8Array([9, 9, 1, 2, 3]);
  const second = new FakeWorker();
  await createOffThreadSession('test-hand-over-view', shared.subarray(2), { startWorker: () => second as unknown as Worker, handOver: true });
  const sent = (second.received[0] as { model: ArrayBuffer }).model;
  assert.notEqual(sent, shared.buffer);
  assert.deepEqual([...new Uint8Array(sent)], [1, 2, 3]);
});

test('handed-over bytes that the worker cannot load are read again for this thread, or the fallback is refused', async () => {
  let rereads = 0;
  // The reread bytes are not a model, so the runtime on this thread refuses them: the error comes from there, not the worker.
  await assert.rejects(createOffThreadSession('test-hand-over-reread', new Uint8Array([1, 2, 3]), {
    startWorker: () => new FakeWorker(true) as unknown as Worker, handOver: true, plan: ORT_SINGLE_THREAD,
    reread: async () => { rereads += 1; return { bytes: new Uint8Array([1, 2, 3]) }; },
  }), (error: Error) => !/bad model/.test(error.message));
  assert.equal(rereads, 1, 'read again once, since the first bytes went to the worker');
  await assert.rejects(createOffThreadSession('test-hand-over-none', new Uint8Array([1]), {
    startWorker: () => new FakeWorker(true) as unknown as Worker, handOver: true, plan: { threads: 4, executionProviders: ['wasm'] },
  }), /bad model/, 'without a way to read it again, the worker\'s error stands');
});

test('handed-over bytes a worker on threads cannot load are read again for the one-thread worker, never sent empty', async () => {
  const workers: FakeWorker[] = [];
  let rereads = 0;
  const session = await createOffThreadSession('test-hand-over-threads', new Uint8Array([1, 2, 3]), {
    startWorker: () => {
      const worker = new FakeWorker(workers.length === 0); // the worker on threads fails; the one-thread worker loads
      workers.push(worker);
      return worker as unknown as Worker;
    },
    handOver: true, plan: { threads: 4, executionProviders: ['wasm'] },
    reread: async () => { rereads += 1; return { bytes: new Uint8Array([7, 8, 9]) }; },
  });
  assert.equal(session.where, 'worker');
  assert.equal(rereads, 1, 'read again once, for the one-thread worker');
  const second = workers[1].received[0] as { model: ArrayBuffer; ort: { threads: number } };
  assert.equal(second.ort.threads, 1);
  assert.deepEqual([...new Uint8Array(second.model)], [7, 8, 9], 'the one-thread worker gets the bytes read again');
  session.release();
});

test('a worker given threads that never loads (helpers that cannot start) is given up, and the model loads on one thread', async () => {
  const workers: { threads: number; worker: FakeWorker }[] = [];
  const start = () => {
    const worker = new FakeWorker();
    const post = worker.postMessage.bind(worker);
    worker.postMessage = (message) => {
      const threads = (message as { ort?: { threads?: number } }).ort?.threads ?? 1;
      workers.push({ threads, worker });
      if (message.type === 'init' && threads > 1) return; // hangs at 0% CPU, as onnxruntime did with nested workers
      post(message);
    };
    return worker as unknown as Worker;
  };
  const session = await createOffThreadSession('test-threads-hang', new Uint8Array([1]), {
    startWorker: start, plan: { threads: 4, executionProviders: ['wasm'] }, threadedLoadLimitMs: 50,
  });
  assert.equal(session.where, 'worker');
  assert.deepEqual(workers.map((w) => w.threads), [4, 1]);
  assert.equal(workers[0].worker.terminated, true, 'the stuck worker is ended');
  const out = await session.run({ input: { data: new Float32Array([1, 2]), dims: [2] } });
  assert.deepEqual([...out.output.data], [2, 4]);
  session.release();
});

test('a worker given threads that loads is kept on its threads', async () => {
  const threads: number[] = [];
  const session = await createOffThreadSession('test-threads-ok', new Uint8Array([1]), {
    startWorker: () => {
      const worker = new FakeWorker();
      const post = worker.postMessage.bind(worker);
      worker.postMessage = (message) => { if (message.type === 'init') threads.push((message as { ort?: { threads?: number } }).ort?.threads ?? 1); post(message); };
      return worker as unknown as Worker;
    },
    plan: { threads: 3, executionProviders: ['wasm'] }, threadedLoadLimitMs: 1000,
  });
  assert.deepEqual(threads, [3]);
  session.release();
});

test('a silent single-thread startup is terminated rather than hanging forever', async () => {
  const worker = new FakeWorker();
  worker.postMessage = () => undefined;
  await assert.rejects(createOffThreadSession('silent-load', new Uint8Array([1]), {
    startWorker: () => worker as unknown as Worker, plan: ORT_SINGLE_THREAD,
    onThisThreadFallback: false, workerLoadLimitMs: 5,
  }), /did not load/);
  assert.equal(worker.terminated, true);
});

test('a silent model run terminates the worker, rejects every pending run and tells the provider once', async () => {
  const worker = new FakeWorker();
  let lost = 0;
  const session = await createOffThreadSession('silent-run', new Uint8Array([1]), {
    startWorker: () => worker as unknown as Worker, plan: ORT_SINGLE_THREAD,
    workerRunLimitMs: 5, onLost: () => { lost += 1; },
  });
  worker.postMessage = () => undefined;
  const feeds = { input: { data: new Float32Array([1]), dims: [1] } };
  const first = session.run(feeds);
  const second = session.run(feeds);
  await Promise.all([assert.rejects(first, /did not answer/), assert.rejects(second, /did not answer/)]);
  assert.equal(worker.terminated, true);
  assert.equal(lost, 1);
  await assert.rejects(session.run(feeds), /did not answer/);
});

test('a failed postMessage does not leave a pending run or an abandoned worker', async () => {
  const worker = new FakeWorker();
  let lost = 0;
  const session = await createOffThreadSession('failed-post', new Uint8Array([1]), {
    startWorker: () => worker as unknown as Worker, plan: ORT_SINGLE_THREAD,
    onLost: () => { lost += 1; },
  });
  worker.postMessage = () => { throw new Error('transfer failed'); };
  const feeds = { input: { data: new Float32Array([1]), dims: [1] } };
  await assert.rejects(session.run(feeds), /transfer failed/);
  assert.equal(worker.terminated, true);
  assert.equal(lost, 1);
  await assert.rejects(session.run(feeds), /transfer failed/);
});
