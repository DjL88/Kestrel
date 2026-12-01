/**
 * The edit picture's finish on the graphics processor (WebGPU): `finishStageRgb16` from src/core/master16.ts, ported to
 * the WGSL in finishShaders.ts and planned by finishPlan.ts. Behind the 'gpu-finish' flag (finishEngine.ts), off by
 * default; exports never use it (they stay on the exact CPU path).
 *
 * - Input: the 16-bit stage (S1) as it is, uploaded once per stage as packed samples and unpacked on the graphics
 *   processor into rgba32float (whole 16-bit sample values, so nothing is lost on the way in).
 * - S1b: dehaze's airlight comes from block sums made on the graphics processor in exact u32 integers, read back once per
 *   stage (a few hundred kB) and chosen by the same code as the CPU (dehaze.ts airlightFromBlocks).
 * - Output: drawn straight onto a canvas, with no read-back. `readBack` exists for the self-test and the parity tests.
 * - Every pass is dispatched in tiles of at most GPU_TILE_EDGE square, each its own submission, so no single piece of
 *   work comes near the ~2 s Windows graphics timeout.
 */
import { airlightFromBlocks } from '../../core/dehaze';
import { finishBeforeToneRgb16, type Rgb16Image } from '../../core/master16';
import type { PhotoEdit } from '../../core/photoEdits';
import { airlightBlocks, planGpuFinish, stageFits, staticTables, tilesFor, DEHAZE_MIN_TRANSMISSION, GPU_TILE_EDGE, type GpuFinishPlan, type GpuFinishUnsupported } from './finishPlan';
import { BLOCK_SUMS, BOX, DARK, DEHAZE, DETAIL, FINISH_SHADER, LUMA, PRESENT, TONE_SHADER, UNPACK } from './finishShaders';
import type { GpuHandle } from './gpuDevice';

// WebGPU's flag values (spelled out: not every TypeScript DOM library declares the GPU*Usage globals).
const BUFFER = { MAP_READ: 0x1, COPY_SRC: 0x4, COPY_DST: 0x8, UNIFORM: 0x40, STORAGE: 0x80 } as const;
const TEXTURE = { COPY_SRC: 0x1, TEXTURE_BINDING: 0x4, STORAGE_BINDING: 0x8 } as const;
const STAGE = { FRAGMENT: 0x2, COMPUTE: 0x4 } as const;
const MAP_READ = 0x1;
const SLOT = 256;

type Binding = 'uniform' | 'read' | 'readWrite' | 'texture' | 'storageTexture';
interface Kernel { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout }

function layoutEntry(binding: number, kind: Binding, visibility: number): GPUBindGroupLayoutEntry {
  switch (kind) {
    case 'uniform': return { binding, visibility, buffer: { type: 'uniform' } };
    case 'read': return { binding, visibility, buffer: { type: 'read-only-storage' } };
    case 'readWrite': return { binding, visibility, buffer: { type: 'storage' } };
    case 'texture': return { binding, visibility, texture: { sampleType: 'unfilterable-float' } };
    case 'storageTexture': return { binding, visibility, storageTexture: { access: 'write-only', format: 'rgba32float' } };
  }
}

async function compile(device: GPUDevice, code: string, label: string): Promise<GPUShaderModule> {
  const module = device.createShaderModule({ code, label });
  const info = await module.getCompilationInfo?.();
  const errors = info?.messages.filter((m) => m.type === 'error') ?? [];
  if (errors.length) throw new Error(`${label}: ${errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; ')}`);
  return module;
}

async function kernel(device: GPUDevice, code: string, label: string, bindings: Binding[]): Promise<Kernel> {
  const layout = device.createBindGroupLayout({ label, entries: bindings.map((kind, i) => layoutEntry(i, kind, STAGE.COMPUTE)) });
  const module = await compile(device, code, label);
  const pipeline = await device.createComputePipelineAsync({ label, layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'main' } });
  return { pipeline, layout };
}

interface Step {
  kernel: Kernel;
  resources: GPUBindingResource[];
  a?: readonly number[];
  b?: readonly number[];
  c?: readonly number[];
  /** Dispatch this many invocations once, untiled, instead of the picture in tiles. */
  grid?: [number, number];
}

/**
 * `superseded`: a newer render was asked for before this one started, so this one was skipped (latest wins).
 * `failed` also marks the finisher `faulted`, and finishEngine then leaves the WebGPU rung for this session.
 */
export type GpuFinishResult = { ok: true; plan: GpuFinishPlan; ms: number } | { ok: false; reason: GpuFinishUnsupported | 'lost' | 'no-stage' | 'failed' | 'superseded'; message?: string };
export type GpuStageResult = { ok: true } | { ok: false; reason: 'empty' | 'too-large' | 'lost' | 'failed'; message?: string };

/**
 * One finisher, one device. Every call that touches the working pictures (setStage, render, readBack) runs in turn on
 * one queue, so a render owns the four working pictures and its result from its first pass until it has been drawn or
 * read back, and a new stage never destroys buffers a render in flight is using.
 */
export class GpuFinisher {
  private kernels!: Record<'unpack' | 'blocks' | 'box' | 'dark' | 'dehaze' | 'tone' | 'luma' | 'detail' | 'finish', Kernel>;
  private presentLayout!: GPUBindGroupLayout;
  private presentPipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  private configured = new WeakSet<GPUCanvasContext>();
  private tables!: GPUBuffer;
  private uniforms: GPUBuffer | null = null;
  private stage: Rgb16Image | null = null;
  private packed: GPUBuffer | null = null;
  private before: { key: string; buffer: GPUBuffer } | null = null;
  private pictures: GPUTexture[] = [];
  private size: [number, number] = [0, 0];
  private air: Promise<[number, number, number]> | null = null;
  /** Why the last stage was refused before anything was allocated ('too-large', 'empty'), so renders say so. */
  private refused: 'empty' | 'too-large' | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private latest = 0;
  private destroyed = false;
  /** A stage upload or render failed on the graphics processor (out of memory, validation): finishEngine demotes. */
  faulted = false;
  private constructor(readonly gpu: GpuHandle, readonly tileEdge: number) {}

  static async create(gpu: GpuHandle, tileEdge = GPU_TILE_EDGE): Promise<GpuFinisher> {
    const f = new GpuFinisher(gpu, tileEdge);
    const { device } = gpu;
    const [unpack, blocks, box, dark, dehaze, tone, luma, detail, finish] = await Promise.all([
      kernel(device, UNPACK, 'kestrel-unpack', ['uniform', 'read', 'storageTexture']),
      kernel(device, BLOCK_SUMS, 'kestrel-airlight-blocks', ['uniform', 'texture', 'readWrite']),
      kernel(device, BOX, 'kestrel-box', ['uniform', 'texture', 'storageTexture']),
      kernel(device, DARK, 'kestrel-dark', ['uniform', 'texture', 'storageTexture']),
      kernel(device, DEHAZE, 'kestrel-dehaze', ['uniform', 'texture', 'texture', 'storageTexture']),
      kernel(device, TONE_SHADER, 'kestrel-tone', ['uniform', 'texture', 'storageTexture', 'read', 'read', 'read']),
      kernel(device, LUMA, 'kestrel-luma', ['uniform', 'texture', 'storageTexture']),
      kernel(device, DETAIL, 'kestrel-detail', ['uniform', 'texture', 'texture', 'storageTexture']),
      kernel(device, FINISH_SHADER, 'kestrel-finish', ['uniform', 'texture', 'texture', 'storageTexture', 'read', 'read', 'read']),
    ]);
    f.kernels = { unpack, blocks, box, dark, dehaze, tone, luma, detail, finish };
    f.presentLayout = device.createBindGroupLayout({ label: 'kestrel-present', entries: [layoutEntry(0, 'texture', STAGE.FRAGMENT)] });
    const t = staticTables();
    f.tables = device.createBuffer({ label: 'kestrel-tables', size: t.byteLength, usage: BUFFER.STORAGE | BUFFER.COPY_DST });
    device.queue.writeBuffer(f.tables, 0, t);
    return f;
  }

  /** Run `job` after every call queued before it, whether those succeeded or not. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Drop the stage and everything made from it. */
  private dropStage(): void {
    this.stage = null;
    this.air = null;
    this.before?.buffer.destroy();
    this.before = null;
    this.packed?.destroy();
    this.packed = null;
    for (const t of this.pictures) t.destroy();
    this.pictures = [];
    this.size = [0, 0];
  }

  /**
   * The stage this finisher works from. Kept by reference: the caller must not change its samples afterwards. Its size
   * is checked against GPU_MAX_PIXELS and the device's limits before anything is allocated; a stage that does not fit
   * is refused ('too-large') and renders say so until the next stage. An allocation the graphics processor cannot make
   * (out of memory) is caught, drops the stage and marks the finisher faulted.
   */
  setStage(stage: Rgb16Image): Promise<GpuStageResult> {
    return this.serial(async (): Promise<GpuStageResult> => {
      if (this.destroyed || this.gpu.isLost()) return { ok: false, reason: 'lost' };
      const fits = stageFits(stage.width, stage.height, this.gpu);
      if (!fits.ok) {
        this.dropStage();
        this.refused = fits.reason;
        return fits;
      }
      this.refused = null;
      const { device } = this.gpu;
      device.pushErrorScope('out-of-memory');
      device.pushErrorScope('validation');
      this.stage = stage;
      this.air = null;
      this.before?.buffer.destroy();
      this.before = null;
      this.packed?.destroy();
      this.packed = this.upload(stage.data, 'kestrel-stage');
      if (this.size[0] !== stage.width || this.size[1] !== stage.height) {
        for (const t of this.pictures) t.destroy();
        this.pictures = [0, 1, 2, 3].map((i) => device.createTexture({
          label: `kestrel-picture-${i}`, size: [stage.width, stage.height], format: 'rgba32float',
          usage: TEXTURE.TEXTURE_BINDING | TEXTURE.STORAGE_BINDING | TEXTURE.COPY_SRC,
        }));
        this.size = [stage.width, stage.height];
      }
      const validation = await device.popErrorScope();
      const memory = await device.popErrorScope();
      const error = memory ?? validation;
      if (error || this.gpu.isLost()) {
        this.dropStage();
        if (this.gpu.isLost()) return { ok: false, reason: 'lost' };
        this.faulted = true;
        return { ok: false, reason: 'failed', message: error?.message };
      }
      return { ok: true };
    });
  }

  private upload(data: Uint16Array, label: string): GPUBuffer {
    const bytes = Math.ceil(data.byteLength / 4) * 4;
    const buffer = this.gpu.device.createBuffer({ label, size: Math.max(4, bytes), usage: BUFFER.STORAGE | BUFFER.COPY_DST });
    const view = data.byteLength === bytes && data.byteOffset % 4 === 0 ? data : (() => { const padded = new Uint16Array(bytes / 2); padded.set(data); return padded; })();
    this.gpu.device.queue.writeBuffer(buffer, 0, view.buffer, view.byteOffset, bytes);
    return buffer;
  }

  /**
   * Finish `edit` and draw it on `canvas` (sized to the stage). Resolves once the work is submitted and done. Renders run
   * one at a time; one still waiting when a newer one is asked for is skipped ('superseded'), so a slider drag draws only
   * the latest value and never a picture another render has half overwritten.
   */
  render(edit: PhotoEdit, canvas: HTMLCanvasElement | OffscreenCanvas | null, imageEdge?: number): Promise<GpuFinishResult> {
    const ticket = ++this.latest;
    return this.serial(async (): Promise<GpuFinishResult> => {
      if (ticket !== this.latest) return { ok: false, reason: 'superseded' };
      const started = performance.now();
      try {
        const run = await this.run(edit, imageEdge);
        if (!run.ok) return run;
        if (canvas) this.present(run.picture, canvas);
        await this.gpu.device.queue.onSubmittedWorkDone();
        if (this.gpu.isLost() || this.destroyed) return { ok: false, reason: 'lost' };
        return { ok: true, plan: run.plan, ms: performance.now() - started };
      } catch (error) {
        const lost = this.gpu.isLost() || this.destroyed;
        if (!lost) this.faulted = true;
        return { ok: false, reason: lost ? 'lost' : 'failed', message: error instanceof Error ? error.message : String(error) };
      }
    });
  }

  /** The finished picture as 16-bit RGB (for the self-test and parity tests only; the screen path never reads back). */
  readBack(edit: PhotoEdit, imageEdge?: number): Promise<{ ok: true; image: Rgb16Image; plan: GpuFinishPlan } | { ok: false; reason: string }> {
    return this.serial(() => this.readBackNow(edit, imageEdge));
  }

  private async readBackNow(edit: PhotoEdit, imageEdge?: number): Promise<{ ok: true; image: Rgb16Image; plan: GpuFinishPlan } | { ok: false; reason: string }> {
    const run = await this.run(edit, imageEdge);
    if (!run.ok) return run;
    const { device } = this.gpu;
    const [width, height] = this.size;
    const rowBytes = Math.ceil((width * 16) / 256) * 256;
    const read = device.createBuffer({ size: rowBytes * height, usage: BUFFER.MAP_READ | BUFFER.COPY_DST });
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: run.picture }, { buffer: read, bytesPerRow: rowBytes }, [width, height]);
    device.queue.submit([encoder.finish()]);
    try {
      await read.mapAsync(MAP_READ);
    } catch {
      read.destroy();
      return { ok: false, reason: this.gpu.isLost() ? 'lost' : 'read-failed' };
    }
    const floats = new Float32Array(read.getMappedRange());
    const data = new Uint16Array(width * height * 3);
    const stride = rowBytes / 4;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * stride + x * 4, o = (y * width + x) * 3;
        data[o] = floats[i]; data[o + 1] = floats[i + 1]; data[o + 2] = floats[i + 2];
      }
    }
    read.unmap();
    read.destroy();
    return { ok: true, image: { width, height, data }, plan: run.plan };
  }

  /** Release everything. Calls still queued then answer 'lost'. */
  destroy(): void {
    this.destroyed = true;
    this.dropStage();
    this.uniforms?.destroy();
    this.uniforms = null;
    this.tables?.destroy();
  }

  private async run(edit: PhotoEdit, imageEdge?: number): Promise<{ ok: true; picture: GPUTexture; plan: GpuFinishPlan } | { ok: false; reason: GpuFinishUnsupported | 'lost' | 'no-stage' }> {
    if (this.destroyed || this.gpu.isLost()) return { ok: false, reason: 'lost' };
    if (this.refused) return { ok: false, reason: this.refused };
    const stage = this.stage;
    if (!stage || !this.packed) return { ok: false, reason: 'no-stage' };
    const planned = planGpuFinish(edit, stage.width, stage.height, imageEdge);
    if (!planned.ok) return planned;
    const plan = planned.plan;
    const { device } = this.gpu;
    const [t0, t1, x, y] = this.pictures;
    const k = this.kernels;
    let input = this.packed;
    if (plan.cpuBefore) input = this.beforeTone(stage, edit, imageEdge);
    const steps: Step[] = [{ kernel: k.unpack, resources: [{ buffer: input }, t0.createView()] }];
    let current = t0, spare = t1;
    const swap = () => { const was = current; current = spare; spare = was; };
    if (plan.dehaze) {
      const air = await this.airlight();
      if (this.gpu.isLost()) return { ok: false, reason: 'lost' };
      const peak = Math.max(air[0], air[1], air[2]);
      if (plan.dehaze.amount > 0) {
        steps.push({ kernel: k.dark, resources: [current.createView(), x.createView()] });
        const r = [plan.dehaze.boxRadius, 0, 0, 0];
        for (let i = 0; i < 3; i += 1) {
          steps.push({ kernel: k.box, resources: [x.createView(), y.createView()], a: [0, 0, 0, 0], b: r });
          steps.push({ kernel: k.box, resources: [y.createView(), x.createView()], a: [1, 0, 0, 0], b: r });
        }
      }
      steps.push({ kernel: k.dehaze, resources: [current.createView(), x.createView(), spare.createView()],
        a: [...air, peak], c: [plan.dehaze.amount, plan.dehaze.omega, plan.dehaze.k, DEHAZE_MIN_TRANSMISSION] });
      swap();
    }
    const transient: GPUBuffer[] = [];
    const storage = (data: Float32Array, label: string) => {
      const buffer = device.createBuffer({ label, size: Math.max(16, data.byteLength), usage: BUFFER.STORAGE | BUFFER.COPY_DST });
      device.queue.writeBuffer(buffer, 0, data);
      transient.push(buffer);
      return buffer;
    };
    if (plan.tone) {
      steps.push({ kernel: k.tone, resources: [current.createView(), spare.createView(), { buffer: storage(plan.tone, 'kestrel-tone') }, { buffer: this.tables }, { buffer: storage(plan.curves, 'kestrel-curves') }] });
      swap();
    }
    if (plan.detail) {
      const r = [...plan.detail.radii, 0];
      steps.push({ kernel: k.luma, resources: [current.createView(), x.createView()] });
      steps.push({ kernel: k.box, resources: [x.createView(), y.createView()], a: [0, 0, 0, 0], b: r });
      steps.push({ kernel: k.box, resources: [y.createView(), x.createView()], a: [1, 0, 0, 0], b: r });
      steps.push({ kernel: k.detail, resources: [current.createView(), x.createView(), spare.createView()], a: [plan.detail.sharpen, plan.detail.texture, plan.detail.clarity, 0] });
      swap();
    }
    if (plan.finishing) {
      const fin = plan.finishing;
      let soft = x;
      if (fin.blurRadius) {
        const r = [fin.blurRadius, fin.blurRadius, fin.blurRadius, 0];
        steps.push({ kernel: k.box, resources: [current.createView(), x.createView()], a: [0, 1, 0, 0], b: r });
        steps.push({ kernel: k.box, resources: [x.createView(), y.createView()], a: [1, 1, 0, 0], b: r });
        for (let i = 0; i < 2; i += 1) {
          steps.push({ kernel: k.box, resources: [y.createView(), x.createView()], a: [0, 1, 0, 0], b: r });
          steps.push({ kernel: k.box, resources: [x.createView(), y.createView()], a: [1, 1, 0, 0], b: r });
        }
        soft = y;
      }
      steps.push({ kernel: k.finish, resources: [current.createView(), soft.createView(), spare.createView(),
        { buffer: storage(fin.params, 'kestrel-finishing') }, { buffer: storage(fin.columns, 'kestrel-columns') }, { buffer: storage(fin.rows, 'kestrel-rows') }] });
      swap();
    }
    device.pushErrorScope('out-of-memory');
    device.pushErrorScope('validation');
    let thrown: unknown = null;
    try { this.dispatch(steps); } catch (e) { thrown = e; }
    const validation = await device.popErrorScope();
    const memory = await device.popErrorScope();
    const error = memory ?? validation;
    for (const buffer of transient) buffer.destroy();
    if (thrown) throw thrown;
    if (error) throw new Error(`graphics processor finish: ${error.message}`);
    if (this.gpu.isLost()) return { ok: false, reason: 'lost' };
    return { ok: true, picture: current, plan };
  }

  /** Each step over the picture in tiles, every tile its own submission; uniforms for all of them written at once. */
  private dispatch(steps: Step[]): void {
    const { device } = this.gpu;
    const [width, height] = this.size;
    const tiles = tilesFor(width, height, this.tileEdge);
    const slots: { step: Step; tile: { x: number; y: number; w: number; h: number } }[] = [];
    for (const step of steps) {
      if (step.grid) slots.push({ step, tile: { x: 0, y: 0, w: step.grid[0], h: step.grid[1] } });
      else for (const tile of tiles) slots.push({ step, tile });
    }
    const bytes = slots.length * SLOT;
    if (!this.uniforms || this.uniforms.size < bytes) {
      this.uniforms?.destroy();
      this.uniforms = device.createBuffer({ label: 'kestrel-pass', size: Math.max(bytes, 64 * SLOT), usage: BUFFER.UNIFORM | BUFFER.COPY_DST });
    }
    const data = new ArrayBuffer(bytes);
    slots.forEach(({ step, tile }, i) => {
      const u = new Uint32Array(data, i * SLOT, 4);
      u.set([tile.x, tile.y, tile.w, tile.h]);
      new Float32Array(data, i * SLOT + 16, 4).set(step.a ?? [0, 0, 0, 0]);
      new Int32Array(data, i * SLOT + 32, 4).set(step.b ?? [0, 0, 0, 0]);
      new Float32Array(data, i * SLOT + 48, 4).set(step.c ?? [0, 0, 0, 0]);
    });
    device.queue.writeBuffer(this.uniforms, 0, data);
    slots.forEach(({ step, tile }, i) => {
      const group = device.createBindGroup({
        layout: step.kernel.layout,
        entries: [{ binding: 0, resource: { buffer: this.uniforms!, offset: i * SLOT, size: 64 } },
          ...step.resources.map((resource, j) => ({ binding: j + 1, resource }))],
      });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(step.kernel.pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(tile.w / 8), Math.ceil(tile.h / 8));
      pass.end();
      device.queue.submit([encoder.finish()]);
    });
  }

  /** S1b: the airlight from block sums made on the graphics processor (exact u32), chosen as on the CPU. Once per stage. */
  private airlight(): Promise<[number, number, number]> {
    if (this.air) return this.air;
    this.air = (async () => {
      const { device } = this.gpu;
      const [width, height] = this.size;
      const { bw, bh } = airlightBlocks(width, height);
      const sums = device.createBuffer({ size: bw * bh * 16, usage: BUFFER.STORAGE | BUFFER.COPY_SRC });
      const read = device.createBuffer({ size: bw * bh * 16, usage: BUFFER.MAP_READ | BUFFER.COPY_DST });
      const [t0] = this.pictures;
      this.dispatch([
        { kernel: this.kernels.unpack, resources: [{ buffer: this.packed! }, t0.createView()] },
        { kernel: this.kernels.blocks, resources: [t0.createView(), { buffer: sums }], b: [bw, bh, 0, 0], grid: [bw, bh] },
      ]);
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(sums, 0, read, 0, bw * bh * 16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(MAP_READ);
      const words = new Uint32Array(read.getMappedRange().slice(0));
      read.unmap();
      read.destroy();
      sums.destroy();
      const rgb = new Float64Array(bw * bh * 3);
      const counts = new Uint32Array(bw * bh);
      for (let b = 0; b < bw * bh; b += 1) {
        rgb[b * 3] = words[b * 4]; rgb[b * 3 + 1] = words[b * 4 + 1]; rgb[b * 3 + 2] = words[b * 4 + 2]; counts[b] = words[b * 4 + 3];
      }
      return airlightFromBlocks(rgb, counts, bw, bh, 65535);
    })();
    this.air.catch(() => { this.air = null; });
    return this.air;
  }

  /** Capture detail is not ported: the main processor runs dehaze and capture detail, then the shaders start at tone. */
  private beforeTone(stage: Rgb16Image, edit: PhotoEdit, imageEdge?: number): GPUBuffer {
    const key = JSON.stringify([edit.dehaze ?? null, edit.captureSharpen ?? null, edit.deblur ?? null, imageEdge ?? null]);
    if (this.before?.key === key) return this.before.buffer;
    const copy: Rgb16Image = { width: stage.width, height: stage.height, data: stage.data.slice() };
    finishBeforeToneRgb16(copy, edit, imageEdge);
    this.before?.buffer.destroy();
    this.before = { key, buffer: this.upload(copy.data, 'kestrel-before-tone') };
    return this.before.buffer;
  }

  private present(picture: GPUTexture, canvas: HTMLCanvasElement | OffscreenCanvas): void {
    const { device } = this.gpu;
    const [width, height] = this.size;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
    if (!context) return;
    const format = navigator.gpu.getPreferredCanvasFormat();
    if (!this.configured.has(context)) { context.configure({ device, format, alphaMode: 'opaque' }); this.configured.add(context); }
    let pipeline = this.presentPipelines.get(format);
    if (!pipeline) {
      const module = device.createShaderModule({ code: PRESENT, label: 'kestrel-present' });
      pipeline = device.createRenderPipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [this.presentLayout] }),
        vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
      });
      this.presentPipelines.set(format, pipeline);
    }
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: this.presentLayout, entries: [{ binding: 0, resource: picture.createView() }] }));
    pass.draw(3);
    pass.end();
    device.queue.submit([encoder.finish()]);
  }
}
