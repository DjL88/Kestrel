import { readFile } from 'node:fs/promises';
import { expect, test, type Download } from '@playwright/test';
import { addAndTime, batchExportAndTime, editOneAndTime, openV3, type BenchFile } from './bench/v3E2eFlow';
import { cullAndTime, dragExposureAndTime, memorySample } from './bench/v3Measures';

// A CI-sized run of the end-to-end V3 benchmark's steps (tests/bench/v3E2eFlow.ts, `npm run bench:v3`) on drawn JPEGs,
// so the benchmark keeps working as the UI changes. No NEF and no one's photo. The numbers are printed, never
// enforced: what is asserted is that every step finishes and the saves happen.

async function drawn(page: import('@playwright/test').Page, n: number): Promise<BenchFile[]> {
  const pictures = await page.evaluate((count) => Array.from({ length: count }, (_, i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000; canvas.height = 2000;
    const g = canvas.getContext('2d')!;
    const sky = g.createLinearGradient(0, 0, 0, 2000);
    sky.addColorStop(0, '#5f7fa3'); sky.addColorStop(1, '#c9d6e3');
    g.fillStyle = sky; g.fillRect(0, 0, 3000, 2000);
    for (let y = 800; y < 1400; y += 8) for (let x = 1600 + i * 40; x < 2200 + i * 40; x += 8) {
      g.fillStyle = (x + y) % 16 === 0 ? '#101010' : '#f0e6d0';
      g.fillRect(x, y, 8, 8);
    }
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }), n);
  return pictures.map((data, i) => ({ name: `BENCH_${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') }));
}

test('V3 end-to-end benchmark steps run on drawn JPEGs (smoke; numbers reported only)', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name === 'phone', 'the benchmark is timed on the computer layout');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openV3(page);
  const imported = await addAndTime(page, await drawn(page, 1), 60_000);
  expect(imported.allMeasuredMs, 'the photo was measured').not.toBeNull();
  const got: { drag?: Awaited<ReturnType<typeof dragExposureAndTime>> } = {};
  const memory: Awaited<ReturnType<typeof memorySample>>[] = [];
  const one = await editOneAndTime(page, 120_000, {
    raw: false,
    at: async (stage) => {
      if (stage === 'before-export') got.drag = await dragExposureAndTime(page, 60_000);
      else memory.push(await memorySample(page, stage));
    },
  });
  const drag = got.drag!;
  expect(drag.inputEvents, 'the drag moved the slider').toBeGreaterThan(0);
  expect(drag.exactAfterReleaseMs, 'Exact came back after letting go').not.toBeNull();
  expect(memory.map((m) => m.stage)).toEqual(['fit', '100%', 'exported']);
  expect(one.exactRawMs, 'Edit reached Exact').not.toBeNull();
  expect(one.detailMs, '100% detail finished').not.toBeNull();
  expect(one.exportMs, 'the save finished').not.toBeNull();
  expect(one.exportFiles).toBeGreaterThan(0);

  const second = await browser.newPage();
  await openV3(second);
  await addAndTime(second, await drawn(second, 2), 60_000);
  const cull = await cullAndTime(second, 1);
  expect(cull.painted, "the next photo's picture was painted after the arrow key").toBe(1);
  const batchDownloads: Download[] = [];
  second.on('download', (download) => batchDownloads.push(download));
  const batch = await batchExportAndTime(second, 2, 180_000);
  expect(batch.allReadyMs, 'both photos were ready to save').not.toBeNull();
  expect(batch.exportMs, 'the batch save finished').not.toBeNull();
  expect(batch.exportFiles, 'both photos downloaded separately').toBe(2);
  const bytes = await Promise.all(batchDownloads.map(async (download) => readFile(await download.path())));
  for (const jpeg of bytes) expect(jpeg.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(batch.exportBytes, 'the benchmark counted the bytes of both JPEGs').toBe(bytes.reduce((total, jpeg) => total + jpeg.length, 0));
  await second.close();

  console.log(`[v3-bench-smoke] import ${JSON.stringify(imported)}\n  one ${JSON.stringify(one)}\n  drag ${JSON.stringify(drag)}\n  memory ${JSON.stringify(memory)}\n  cull ${JSON.stringify(cull)}\n  batch ${JSON.stringify(batch)}`);
  expect(errors).toEqual([]);
});
