import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import type { Rgb16Image } from '../../core/master16';
import type { GpuHandle } from './gpuDevice';
import { GpuFinisher } from './gpuFinish';

// A stand-in WebGPU device that records what is allocated, destroyed and finished, so the finisher's ordering (one call
// at a time, latest render wins, size checks before allocation, out-of-memory caught) is checked in Node. The shaders'
// numbers are checked on a real device by tests/v3-dev-gpu-finish.spec.ts.

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

function fakeGpu(options: { maxTextureDimension2D?: number; maxStorageBufferBindingSize?: number } = {}) {
  const log: string[] = [];
  const scopes: GPUErrorFilter[] = [];
  const fail: { scope: GPUErrorFilter | null } = { scope: null };
  const nothing = () => ({});
  const device = {
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: nothing,
    createPipelineLayout: nothing,
    createBindGroup: nothing,
    createComputePipelineAsync: async () => ({}),
    createBuffer: ({ label, size }: { label?: string; size: number }) => {
      if (label) log.push(`buffer ${label}`);
      return { label, size, destroy: () => { if (label) log.push(`destroy ${label}`); }, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(size), unmap: () => {} };
    },
    createTexture: ({ label }: { label: string }) => {
      log.push(`texture ${label}`);
      return { createView: nothing, destroy: () => log.push(`destroy ${label}`) };
    },
    createCommandEncoder: () => ({
      beginComputePass: () => ({ setPipeline: () => {}, setBindGroup: () => {}, dispatchWorkgroups: () => {}, end: () => {} }),
      finish: nothing, copyTextureToBuffer: () => {}, copyBufferToBuffer: () => {},
    }),
    queue: {
      writeBuffer: () => {},
      submit: () => {},
      onSubmittedWorkDone: async () => { await tick(); log.push('work done'); },
    },
    pushErrorScope: (filter: GPUErrorFilter) => { scopes.push(filter); },
    popErrorScope: async () => {
      await tick();
      const filter = scopes.pop()!;
      if (fail.scope === filter) { fail.scope = null; return { message: `${filter} error` }; }
      return null;
    },
  };
  const handle: GpuHandle = {
    device: device as unknown as GPUDevice,
    adapter: { vendor: 'test', architecture: '', description: 'stand-in', fallback: false },
    maxTextureDimension2D: options.maxTextureDimension2D ?? 16384,
    maxStorageBufferBindingSize: options.maxStorageBufferBindingSize ?? 1 << 30,
    isLost: () => false,
    lost: new Promise<string>(() => {}),
  };
  return { handle, log, fail };
}

const stage = (width: number, height: number): Rgb16Image => ({ width, height, data: new Uint16Array(width * height * 3) });
const edit = (fields: Partial<PhotoEdit> = {}): PhotoEdit => ({ ...DEFAULT_EDIT, ...fields });

test('GPU finisher: a stage over the size limit is refused before anything is allocated', async () => {
  const { handle, log } = fakeGpu();
  const finisher = await GpuFinisher.create(handle);
  log.length = 0;
  assert.deepEqual(await finisher.setStage(stage(4000, 2200)), { ok: false, reason: 'too-large' });
  assert.deepEqual(log, []);
  assert.deepEqual(await finisher.render(edit(), null), { ok: false, reason: 'too-large' });
  assert.equal(finisher.faulted, false);
  // The next stage that fits clears the refusal.
  assert.deepEqual(await finisher.setStage(stage(8, 8)), { ok: true });
  assert.equal((await finisher.render(edit(), null)).ok, true);
});

test('GPU finisher: the device\'s texture edge and storage-buffer limits are checked first too', async () => {
  const small = fakeGpu({ maxTextureDimension2D: 1000 });
  const a = await GpuFinisher.create(small.handle);
  small.log.length = 0;
  assert.deepEqual(await a.setStage(stage(1200, 10)), { ok: false, reason: 'too-large' });
  assert.deepEqual(small.log, []);
  const narrow = fakeGpu({ maxStorageBufferBindingSize: 128 * 128 * 6 - 4 });
  const b = await GpuFinisher.create(narrow.handle);
  narrow.log.length = 0;
  assert.deepEqual(await b.setStage(stage(128, 128)), { ok: false, reason: 'too-large' });
  assert.deepEqual(narrow.log, []);
});

test('GPU finisher: an allocation out of memory is caught, drops the stage and marks the finisher faulted', async () => {
  const { handle, fail } = fakeGpu();
  const finisher = await GpuFinisher.create(handle);
  fail.scope = 'out-of-memory';
  const staged = await finisher.setStage(stage(16, 16));
  assert.equal(staged.ok, false);
  assert.equal(!staged.ok && staged.reason, 'failed');
  assert.equal(finisher.faulted, true);
  assert.deepEqual(await finisher.render(edit(), null), { ok: false, reason: 'no-stage' });
});

test('GPU finisher: a render that fails on the device marks the finisher faulted', async () => {
  const { handle, fail } = fakeGpu();
  const finisher = await GpuFinisher.create(handle);
  await finisher.setStage(stage(16, 16));
  fail.scope = 'validation';
  const result = await finisher.render(edit(), null);
  assert.equal(result.ok, false);
  assert.equal(!result.ok && result.reason, 'failed');
  assert.equal(finisher.faulted, true);
});

test('GPU finisher: renders run one at a time and only the latest one waiting is drawn', async () => {
  const { handle } = fakeGpu();
  const finisher = await GpuFinisher.create(handle);
  await finisher.setStage(stage(16, 16));
  const results = await Promise.all([finisher.render(edit({ exposure: 0.5 }), null), finisher.render(edit({ exposure: 1 }), null), finisher.render(edit({ exposure: 1.5 }), null)]);
  assert.deepEqual(results.map((r) => (r.ok ? 'ok' : r.reason)), ['superseded', 'superseded', 'ok']);
  // One already running is never cut short by a newer one: it finishes, then the newer one runs.
  const first = finisher.render(edit({ exposure: 0.5 }), null);
  await tick();
  const second = finisher.render(edit({ exposure: 1 }), null);
  assert.deepEqual([(await first).ok, (await second).ok], [true, true]);
});

test('GPU finisher: a new stage waits for the render in flight before its buffers are replaced', async () => {
  const { handle, log } = fakeGpu();
  const finisher = await GpuFinisher.create(handle);
  await finisher.setStage(stage(16, 16));
  log.length = 0;
  const rendering = finisher.render(edit({ exposure: 0.5, contrast: 0.3 }), null);
  const staged = finisher.setStage(stage(24, 24));
  assert.equal((await rendering).ok, true);
  assert.deepEqual(await staged, { ok: true });
  const done = log.indexOf('work done');
  assert.ok(done >= 0, log.join(', '));
  assert.ok(log.indexOf('destroy kestrel-stage') > done, log.join(', '));
  assert.ok(log.indexOf('destroy kestrel-picture-0') > done, log.join(', '));
});
