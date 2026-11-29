// Local debugging only (not committed).
import { test } from '@playwright/test';
import { newProject, previewOn, studio } from './goldenPath';
test('debug live timeline', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop');
  test.setTimeout(300_000);
  await previewOn(page, 'flight-batch', 'flight-batch-live');
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  page.on('console', (m) => { if (/live|error/i.test(m.text())) console.log('CONSOLE', m.text()); });
  await newProject(page, 'Dbg');
  const root = studio(page);
  await root.getByTestId('flight-chip-autopilot').click();
  const files = await page.evaluate(async (n) => {
    const w = 3000, h = 2000; const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }); const ctx = canvas.getContext('2d')!; const out: string[] = [];
    for (let k = 0; k < n; k += 1) { ctx.fillStyle = 'rgb(8,9,11)'; ctx.fillRect(0, 0, w, h); ctx.fillStyle = `rgb(${28 + k % 20},48,68)`; ctx.fillRect(w * 0.3 + k * 4, h * 0.3, w * 0.4, h * 0.2);
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', 0.9)); const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); out.push(btoa(s)); }
    return out; }, 36);
  const picker = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: 'Import', exact: true }).first().click();
  await root.getByRole('button', { name: /^Tasks/ }).first().click();
  const t0 = Date.now();
  await (await picker).setFiles(files.map((b, i) => ({ name: `D_${String(i + 1).padStart(4, '0')}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(b, 'base64') })));
  let last = '';
  while (Date.now() - t0 < 60_000) {
    const snap = await page.evaluate(() => {
      const section = document.querySelector('section[aria-label="Processing tasks"]');
      return [...(section?.querySelectorAll('[data-testid="task-row"]') ?? [])].map((row) => { const p = row.querySelectorAll('p'); return `${p[0]?.textContent}|${p[1]?.textContent}|${[...p].map((x) => x.textContent).find((x) => /of \d+/.test(x ?? '')) ?? ''}`; }).join(' ;; ')
        + ' ## strip=' + document.querySelectorAll('.inflight-v2 [role="listbox"][aria-label="Project photographs"] [role="option"]').length;
    });
    if (snap !== last) { console.log(`T+${Date.now() - t0}`, snap); last = snap; }
    await page.waitForTimeout(100);
  }
});
