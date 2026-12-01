import { expect, test } from '@playwright/test';

// Runs on the Vite dev server (`npm run test:e2e:dev`): imports src/core/canvasEdit.ts in the page. The full-quality
// preview drawn in steps (applyCanvasPhotoEditInSteps, so the page answers clicks between them) must give exactly the
// bytes of the one-pass draw (applyCanvasPhotoEdit), and must actually let other work run while it draws: on the CPU
// path, and on the graphics-card path (the same commands, read back once a fence says they are done).

test.beforeAll(async ({ request }) => {
  test.setTimeout(420_000);
  await request.get('/src/core/canvasEdit.ts', { timeout: 400_000 });
});

test('the full-quality preview drawn in steps is byte-identical to one pass, and yields to the page', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'pixel maths, checked once');
  test.setTimeout(240_000);
  await page.goto('/v3.html', { waitUntil: 'domcontentloaded' });
  const run = (path: 'cpu' | 'gpu') => page.evaluate(async (path) => {
    const { applyCanvasPhotoEdit, applyCanvasPhotoEditInSteps, setGpuRenderer, setGpuRendererWhenReady } = await import('/src/core/canvasEdit.ts' as string);
    const { renderEditOnGpu, renderEditOnGpuWhenReady } = await import('/src/providers/webglEdit.ts' as string);
    setGpuRenderer(path === 'gpu' ? renderEditOnGpu : null);
    setGpuRendererWhenReady(path === 'gpu' ? renderEditOnGpuWhenReady : null);
    const { fullContext } = await import('/src/core/masks.ts' as string);
    const { createMask } = await import('/src/core/maskTypes.ts' as string);
    const draw = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1600; canvas.height = 1067;
      const g = canvas.getContext('2d', { willReadFrequently: true })!;
      const sky = g.createLinearGradient(0, 0, 0, canvas.height);
      sky.addColorStop(0, '#29405f'); sky.addColorStop(1, '#c9b48a');
      g.fillStyle = sky; g.fillRect(0, 0, canvas.width, canvas.height);
      const image = g.getImageData(0, 0, canvas.width, canvas.height);
      let seed = 3;
      for (let i = 0; i < image.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) >>> 0;
        const n = ((seed >>> 16) % 31) - 15;
        image.data[i] += n; image.data[i + 1] += n; image.data[i + 2] += n;
      }
      g.putImageData(image, 0, 0);
      g.fillStyle = '#101418'; g.fillRect(900, 400, 300, 300);
      return canvas;
    };
    const mask = { ...createMask('radial', 'm1'), edit: { exposure: 0.4, contrast: 0.2 } };
    const edit = { exposure: 0.3, warmth: 0.1, colour: 0.15, contrast: 0.25, clarity: 0.3, texture: 0.2, dehaze: 0.2, denoise: 0.4, masks: [mask] };
    const a = draw();
    applyCanvasPhotoEdit(a, edit, undefined, fullContext(a.width, a.height));
    const b = draw();
    let ranBetween = 0;
    const ticker = setInterval(() => { ranBetween += 1; }, 0);
    const finished = await applyCanvasPhotoEditInSteps(b, edit, undefined, fullContext(b.width, b.height));
    clearInterval(ticker);
    const pa = a.getContext('2d')!.getImageData(0, 0, a.width, a.height).data;
    const pb = b.getContext('2d')!.getImageData(0, 0, b.width, b.height).data;
    let differ = 0, changed = 0;
    const original = draw().getContext('2d')!.getImageData(0, 0, a.width, a.height).data;
    for (let i = 0; i < pa.length; i += 1) { if (pa[i] !== pb[i]) differ += 1; if (pa[i] !== original[i]) changed += 1; }
    // Cancelled at the first pause: stops and says so.
    const c = draw();
    const stopped = await applyCanvasPhotoEditInSteps(c, edit, undefined, fullContext(c.width, c.height), undefined, () => true);
    return { finished, differ, changed, ranBetween, stopped };
  }, path);
  for (const path of ['cpu', 'gpu'] as const) {
    const result = await run(path);
    testInfo.annotations.push({ type: path, description: JSON.stringify(result) });
    expect(result.changed, 'the edit changed the picture').toBeGreaterThan(1000);
    expect(result.differ, 'same bytes as one pass').toBe(0);
    expect(result.finished).toBe(true);
    expect(result.ranBetween, 'other work ran while it drew').toBeGreaterThan(0);
    expect(result.stopped, 'a cancelled draw stops').toBe(false);
  }
});
