import { test } from '@playwright/test';
import { expect, newProject, previewOn, studio } from './goldenPath';

/**
 * Import cost of Auto-pilot while importing (preview `flightBatchLive`): wall time for an import into an Auto-pilot
 * project with the preview off, then on, BENCH_RUNS times each. Not part of CI: run on purpose with KESTREL_PERF=1
 * (BENCH_N photos, default 150; BENCH_THROTTLE, default 6× CPU slowdown; BENCH_ONLY_LIVE to skip the off runs).
 * Synthetic 4000 × 2667 JPEGs made in the page, on throttled headless Chromium; nothing leaves the machine. Each run
 * prints one BENCH line: the time from choosing the files to all N photos in the strip, and how many Auto-pilot checks
 * had completed by then.
 */

const N = Number(process.env.BENCH_N ?? 150);
for (let run = 1; run <= Number(process.env.BENCH_RUNS ?? 3); run += 1) for (const LIVE of (process.env.BENCH_ONLY_LIVE ? [true] : [false, true])) {
  test(`bench import ${N} live=${LIVE} run ${run}`, async ({ page }, testInfo) => {
    test.skip(!process.env.KESTREL_PERF, 'Benchmark: set KESTREL_PERF=1 to run.');
    test.skip(testInfo.project.name !== 'desktop', 'Desktop layout only.');
    test.setTimeout(900_000);
    await previewOn(page, ...(LIVE ? ['flight-batch', 'flight-batch-live'] : ['flight-batch']));
    await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
    await newProject(page, `Bench ${run} ${LIVE ? 'on' : 'off'}`);
    const root = studio(page);
    await root.getByTestId('flight-chip-autopilot').click();
    const files = await page.evaluate(async (n) => {
      const out: string[] = [];
      const w = 4000, h = 2667;
      const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
      const ctx = canvas.getContext('2d')!;
      for (let k = 0; k < n; k += 1) {
        ctx.fillStyle = 'rgb(8, 9, 11)'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = `rgb(${30 + (k % 20)}, 48, 68)`; ctx.fillRect(w * 0.3 + k, h * 0.3, w * 0.4, h * 0.2);
        ctx.fillStyle = 'rgb(72, 45, 22)'; ctx.fillRect(w * 0.3, h * 0.5, w * 0.4, h * 0.2);
        ctx.fillStyle = 'rgb(215, 222, 228)'; ctx.fillRect(k * 10, 10, 6, 6);
        const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.92));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        out.push(btoa(s));
      }
      return out;
    }, N);
    const payload = files.map((b, i) => ({ name: `B${run}${LIVE ? 'L' : 'O'}_${String(i + 1).padStart(4, '0')}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(b, 'base64') }));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.BENCH_THROTTLE ?? 6) });
    const picker = page.waitForEvent('filechooser');
    await root.getByRole('button', { name: 'Import', exact: true }).first().click();
    const t0 = Date.now();
    await (await picker).setFiles(payload);
    // Every photo has arrived when the To review filter counts all of them.
    await expect(root.getByTestId('decision-filter-to-review')).toHaveText(new RegExp(`To review \\(${N}\\)`), { timeout: 800_000 });
    const arrived = Date.now() - t0;
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await root.getByRole('button', { name: /^Tasks/ }).first().click();
    await page.waitForTimeout(300);
    const read = await page.evaluate(async () => {
      const section = document.querySelector('section[aria-label="Processing tasks"]');
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const rows = () => [...(section?.querySelectorAll('[data-testid="task-row"]') ?? [])].map((row) => ({ label: row.querySelector('p')?.textContent ?? '', items: [...row.querySelectorAll('li')].map((li) => li.querySelectorAll('span')[1]?.textContent ?? '') }));
      const tab = (name: string) => [...(section?.querySelectorAll('[role="tab"]') ?? [])].find((el) => el.textContent?.startsWith(name)) as HTMLElement | undefined;
      tab('Active')?.click(); await frame(); const a = rows();
      tab('Completed')?.click(); await frame(); const c = rows();
      const all = [...a, ...c];
      const importRow = c.find((r) => /^Adding/.test(r.label));
      return { autoDone: all.filter((r) => r.label === 'Auto-pilot: editing the new photos').flatMap((r) => r.items).filter((s) => s === 'Completed').length, importDone: Boolean(importRow), activeLabels: a.map((r) => r.label) };
    });
    console.log('BENCH', JSON.stringify({ N, live: LIVE, run, arrivedMs: arrived, autoCompletedRightAfterImport: read.autoDone, importRowCompleted: read.importDone, active: read.activeLabels }));
  });
}
