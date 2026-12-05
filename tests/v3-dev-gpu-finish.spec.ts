import { expect, test } from '@playwright/test';

// Runs on the Vite dev server (`npm run test:e2e:dev`). The WebGPU finish (src/providers/gpu) against the exact CPU
// finish (src/core/master16.ts finishStageRgb16) on synthetic pictures, its start-up self-test, and the fallback ladder.
// Chromium is started with WebGPU allowed; which adapter answered (a real graphics processor or SwiftShader) is printed.
// Where the browser offers no WebGPU adapter the GPU checks are skipped as NOT RUN with the reason: never faked.

test.use({
  // Chromium's full headless mode: it reaches the real graphics processor where there is one (the headless shell only
  // offers SwiftShader). KESTREL_WEBGPU_SWIFTSHADER=1 forces the software adapter, as on a runner without a GPU.
  channel: 'chromium',
  launchOptions: {
    ...(process.env.KESTREL_CHROME_PATH ? { executablePath: process.env.KESTREL_CHROME_PATH } : {}),
    args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader', ...(process.env.KESTREL_WEBGPU_SWIFTSHADER ? ['--use-webgpu-adapter=swiftshader'] : [])],
  },
});

const HARNESS = '/tests/harness/gpu-finish.html';
type Gpu = typeof import('../src/providers/gpu/gpuDevice');
type Finish = typeof import('../src/providers/gpu/gpuFinish');
type SelfTest = typeof import('../src/providers/gpu/selfTest');
type Engine = typeof import('../src/providers/gpu/finishEngine');

test('graphics processor finish matches the exact CPU finish within the screen tolerance', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one browser run is enough: no layout here');
  test.setTimeout(300_000);
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const result = await page.evaluate(async () => {
    const urls = ['/src/providers/gpu/gpuDevice.ts', '/src/providers/gpu/gpuFinish.ts', '/src/providers/gpu/selfTest.ts'];
    const [dev, fin, st] = await Promise.all(urls.map((url) => import(/* @vite-ignore */ url))) as [Gpu, Finish, SelfTest];
    const request = await dev.requestGpu();
    if (!request.ok) return { notRun: request.reason };
    const finisher = await fin.GpuFinisher.create(request.handle);
    const phase = (text: string) => { (window as unknown as { gpuPhase: string }).gpuPhase = text; };
    const rows: { name: string; size: string; max: number; mean: number; max8: number; over: number; over2: number }[] = [];
    for (const [w, h, seed] of [[96, 64, 1], [640, 427, 7]] as const) {
      const stage = st.fixturePicture(w, h, seed);
      const staged = await finisher.setStage(stage);
      if (!staged.ok) return { failed: `stage ${w}x${h}: ${staged.reason}` };
      for (const { name, edit } of st.PARITY_EDITS) {
        phase(`parity ${w}x${h} ${name}`);
        const gpu = await finisher.readBack(edit);
        if (!gpu.ok) return { failed: `${name}: ${gpu.reason}` };
        rows.push({ name, size: `${w}x${h}`, ...st.compareRgb16(gpu.image, st.cpuFinish(stage, edit)) });
      }
    }
    phase('tiles');
    // Tiles: the same picture through 100-pixel tiles must equal the untiled result exactly.
    const stage = st.fixturePicture(640, 427, 7);
    const tiled = await fin.GpuFinisher.create(request.handle, 100);
    await tiled.setStage(stage);
    await finisher.setStage(stage);
    const a = await tiled.readBack(st.SELF_TEST_EDIT), b = await finisher.readBack(st.SELF_TEST_EDIT);
    const tiling = a.ok && b.ok ? st.compareRgb16(a.image, b.image, 0) : null;
    // Masks are not ported: the plan refuses and the caller keeps the CPU finish.
    const masked = await finisher.render({ ...st.SELF_TEST_EDIT, masks: [{ id: 'm1', kind: 'gradient', edit: { exposure: 0.5 } }] as never }, null);
    phase('one at a time');
    // Renders run one at a time and the latest wins: of three asked for at once, only the last is drawn.
    const burst = await Promise.all([finisher.render(st.SELF_TEST_EDIT, null), finisher.render(st.PARITY_EDITS[1].edit, null), finisher.render(st.PARITY_EDITS[7].edit, null)]);
    // A new stage asked for while a render is in flight waits for it, and the next read-back finishes the new stage.
    const other = st.fixturePicture(96, 64, 5);
    const inFlight = finisher.render(st.SELF_TEST_EDIT, null);
    const swapped = finisher.setStage(other);
    const afterSwap = await finisher.readBack(st.SELF_TEST_EDIT);
    const swap = { inFlight: (await inFlight).ok, swapped: await swapped, difference: afterSwap.ok ? st.compareRgb16(afterSwap.image, st.cpuFinish(other, st.SELF_TEST_EDIT)) : afterSwap.reason };
    // A stage over GPU_MAX_PIXELS is refused before anything is allocated, and renders say why until the next stage.
    const huge = { width: 4000, height: 2200, data: new Uint16Array(4000 * 2200 * 3) };
    const tooLarge = { stage: await finisher.setStage(huge), render: await finisher.render(st.SELF_TEST_EDIT, null), faulted: finisher.faulted };
    await finisher.setStage(stage);
    // Speed on a 2560 x 1707 screen picture (synthetic), drawn on the canvas with no read-back. Only on a real graphics
    // processor: a software adapter's times mean nothing, and headless Chromium cannot draw its canvas.
    const timing: Record<string, number | string> = {};
    const canvas = document.getElementById('picture') as HTMLCanvasElement;
    if (request.handle.adapter.fallback) {
      timing.notRun = 'software adapter';
    } else {
      phase('screen size');
      const big = st.fixturePicture(2560, 1707, 3);
      await finisher.setStage(big);
      for (const [name, edit] of [['everything', st.SELF_TEST_EDIT], ['tone only', st.PARITY_EDITS[1].edit]] as const) {
        phase(`timing ${name}`);
        const times: number[] = [];
        for (let i = 0; i < 6; i += 1) {
          const run = await finisher.render(edit, canvas);
          if (!run.ok) return { failed: `timing ${name}: ${run.reason} ${run.message ?? ''}` };
          times.push(run.ms);
        }
        timing[`${name} first ms`] = Math.round(times[0]);
        timing[`${name} median ms`] = Math.round(times.slice(1).sort((x, y) => x - y)[2]);
      }
      const cpuStarted = performance.now();
      st.cpuFinish(big, st.SELF_TEST_EDIT);
      timing['everything CPU ms (this page, one thread)'] = Math.round(performance.now() - cpuStarted);
    }
    const canvasPixel = request.handle.adapter.fallback ? null : [canvas.width, canvas.height];
    finisher.destroy();
    tiled.destroy();
    request.handle.device.destroy();
    phase('done');
    return { adapter: request.handle.adapter, rows, tiling, masked, burst: burst.map((b) => (b.ok ? 'ok' : b.reason)), swap, tooLarge, timing, canvasPixel, tolerance: st.SCREEN_TOLERANCE_16 };
  }).catch(async (error: Error) => ({ failed: `${await page.evaluate(() => (window as unknown as { gpuPhase?: string }).gpuPhase).catch(() => '?')}: ${error.message}` }));
  if ('notRun' in result) test.skip(true, `NOT RUN: no WebGPU (${result.notRun})`);
  if ('failed' in result) console.log(`failed at ${result.failed}`);
  expect(result).not.toHaveProperty('failed');
  const r = result as Exclude<typeof result, { notRun: unknown } | { failed: unknown }>;
  console.log(`adapter: ${JSON.stringify(r.adapter)}`);
  for (const row of r.rows) console.log(`parity ${row.size} ${row.name}: max ${row.max}/65535, mean ${row.mean.toFixed(3)}, max 8-bit ${row.max8}, over tolerance ${row.over}, over 2/65535 ${row.over2} of ${row.size === '96x64' ? 96 * 64 * 3 : 640 * 427 * 3}`);
  console.log(`tiling: ${JSON.stringify(r.tiling)}; timing: ${JSON.stringify(r.timing)}; canvas ${JSON.stringify(r.canvasPixel)}`);
  for (const row of r.rows) {
    expect(row.over, `${row.size} ${row.name}`).toBe(0);
    expect(row.max8, `${row.size} ${row.name}`).toBeLessThanOrEqual(1);
  }
  expect(r.tiling?.max).toBe(0);
  expect(r.masked).toEqual({ ok: false, reason: 'masks' });
  expect(r.burst).toEqual(['superseded', 'superseded', 'ok']);
  expect(r.swap.inFlight).toBe(true);
  expect(r.swap.swapped).toEqual({ ok: true });
  expect((r.swap.difference as { over: number }).over).toBe(0);
  expect(r.tooLarge).toEqual({ stage: { ok: false, reason: 'too-large' }, render: { ok: false, reason: 'too-large' }, faulted: false });
  if (r.canvasPixel) expect(r.canvasPixel).toEqual([2560, 1707]);
});

test('start-up self-test, device loss and the fallback ladder', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one browser run is enough: no layout here');
  test.setTimeout(180_000);
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const result = await page.evaluate(async () => {
    const engine = await import(/* @vite-ignore */ '/src/providers/gpu/finishEngine.ts' as string) as Engine;
    const steps: Record<string, unknown> = {};
    localStorage.setItem(engine.GPU_FINISH_FLAG_KEY, '0');
    // A software adapter is skipped by the app (slower than the CPU); here it may stand in for a graphics processor.
    engine.allowSoftwareAdapterForTests(true);
    steps.flagOff = await engine.finishEngineNow('auto');
    steps.graphicsOff = await engine.finishEngineNow('off');
    localStorage.removeItem(engine.GPU_FINISH_FLAG_KEY); // the default is on
    steps.graphicsOffFlagOn = await engine.finishEngineNow('off');
    const on = await engine.finishEngineNow('auto');
    steps.flagOn = { engine: on.engine, reason: on.reason, selfTest: on.session?.selfTest, adapter: on.session?.adapter };
    if (on.session) {
      // Lose the device once: the next call makes one new device (and self-test).
      on.session.finisher.gpu.device.destroy();
      await on.session.finisher.gpu.lost;
      await new Promise((resolve) => setTimeout(resolve, 0));
      const again = await engine.finishEngineNow('auto');
      steps.afterFirstLoss = { engine: again.engine, reason: again.reason };
      // Lose it a second time: WebGPU stays off for this session, and WebGL2 (or the CPU) takes over.
      again.session?.finisher.gpu.device.destroy();
      await again.session?.finisher.gpu.lost;
      await new Promise((resolve) => setTimeout(resolve, 0));
      steps.afterSecondLoss = await engine.finishEngineNow('auto');
    }
    // A render that fails on the graphics processor (out of memory, validation) leaves WebGPU off for this session.
    await engine.resetGpuFinishSession();
    const fresh = await engine.finishEngineNow('auto');
    if (fresh.session) {
      fresh.session.finisher.faulted = true;
      const demoted = await engine.finishEngineNow('auto');
      steps.afterRenderFailure = { engine: demoted.engine, reason: demoted.reason };
    }
    // As the app runs it: a software adapter is refused, a real graphics processor is used.
    await engine.resetGpuFinishSession();
    engine.allowSoftwareAdapterForTests(false);
    const plain = await engine.finishEngineNow('auto');
    steps.asShipped = { engine: plain.engine, reason: plain.reason };
    await engine.resetGpuFinishSession();
    localStorage.removeItem(engine.GPU_FINISH_FLAG_KEY);
    return steps;
  });
  console.log(`ladder: ${JSON.stringify(result)}`);
  const webgl2 = (result.flagOff as { engine: string }).engine === 'webgl2';
  expect(result.flagOff).toEqual({ engine: webgl2 ? 'webgl2' : 'cpu', reason: webgl2 ? 'flag-off' : 'no-webgl2' });
  expect(result.graphicsOff).toEqual({ engine: 'cpu', reason: 'graphics-off' });
  expect(result.graphicsOffFlagOn).toEqual({ engine: 'cpu', reason: 'graphics-off' });
  const on = result.flagOn as { engine: string; reason: string; selfTest?: { passed: boolean; difference: unknown }; adapter?: { fallback: boolean } };
  if (on.adapter) {
    expect(result.asShipped).toEqual(on.adapter.fallback
      ? { engine: webgl2 ? 'webgl2' : 'cpu', reason: 'software-adapter' } : { engine: 'webgpu', reason: 'self-test-passed' });
  }
  if (on.engine !== 'webgpu') test.skip(true, `NOT RUN: WebGPU rung unavailable here (${on.reason}); fallback was ${on.engine}`);
  expect(on.selfTest?.passed).toBe(true);
  expect(result.afterFirstLoss).toEqual({ engine: 'webgpu', reason: 'self-test-passed' });
  expect(result.afterSecondLoss).toEqual({ engine: webgl2 ? 'webgl2' : 'cpu', reason: 'lost' });
  expect(result.afterRenderFailure).toEqual({ engine: webgl2 ? 'webgl2' : 'cpu', reason: 'render-failed' });
});

test('without WebGPU the ladder falls back to WebGL2, then the CPU', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one browser run is enough: no layout here');
  await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined, configurable: true }); });
  await page.goto(HARNESS, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const result = await page.evaluate(async () => {
    const engine = await import(/* @vite-ignore */ '/src/providers/gpu/finishEngine.ts' as string) as Engine;
    localStorage.setItem(engine.GPU_FINISH_FLAG_KEY, '1');
    const choice = await engine.finishEngineNow('auto');
    const noWebgl = engine.chooseFinishEngine({ graphics: 'auto', flagOn: true, webgpu: { status: 'unavailable', reason: 'no-webgpu' }, webgl2: false });
    localStorage.removeItem(engine.GPU_FINISH_FLAG_KEY);
    return { choice, noWebgl, webgl2: engine.webgl2Available() };
  });
  console.log(`no WebGPU: ${JSON.stringify(result)}`);
  expect(result.choice).toEqual({ engine: result.webgl2 ? 'webgl2' : 'cpu', reason: 'no-webgpu' });
  expect(result.noWebgl).toEqual({ engine: 'cpu', reason: 'no-webgpu' });
});
