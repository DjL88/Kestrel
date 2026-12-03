import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

test('Formats prints export pixels at the chosen paper size, without saving a file', async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === 'phone';
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
    const w = window as Window & { files?: string[] };
    w.files = [];
    document.addEventListener('click', (event) => {
      const link = event.target;
      if (!(link instanceof HTMLAnchorElement) || !link.download.endsWith('.jpg') || !link.href.startsWith('blob:')) return;
      event.preventDefault();
      void fetch(link.href).then((r) => r.arrayBuffer()).then((bytes) => crypto.subtle.digest('SHA-256', bytes))
        .then((hash) => { w.files!.push([...new Uint8Array(hash)].join(',')); });
    });
  });
  await toShare(page, 1);
  const files = () => page.evaluate(() => (window as Window & { files?: string[] }).files ?? []);
  const print = page.getByTestId('v3-share-print');
  const sheet = page.getByTestId('v3-print-photo');
  let count = 0;
  for (const crop of (phone ? [false] : [false, true])) {
    if (crop) {
      await page.getByTestId('v3-share-add').first().click();
      await page.getByTestId('v3-share-preset-ig11').click();
      const shape = page.getByTestId('v3-share-shape').filter({ has: page.getByRole('checkbox', { name: /Instagram Square/ }) });
      await shape.getByTestId('v3-share-photo').click();
      await page.getByTestId('v3-share-shape').filter({ has: page.getByRole('checkbox', { name: /Your frame/ }) })
        .getByRole('checkbox').uncheck();
    }
    await context.setOffline(true);
    if (phone) await print.tap(); else await print.press('Enter');
    const openDialog = sheet.getByRole('button', { name: 'Print', exact: true });
    await expect(openDialog).toBeEnabled({ timeout: 60_000 });
    await expect(sheet.getByText(crop ? /Instagram Square/ : /Your frame/)).toBeVisible();
    await sheet.getByRole('combobox', { name: 'Paper' }).selectOption('6x4');
    await expect(sheet.getByRole('status')).toContainText(/cm, \d+ ppi/);

    // Intercept only the final print handoff, not the pixels or layout. The real browser print UI is outside Playwright.
    const printPage = page.locator('#inflight-photo-print-page');
    await printPage.evaluate((element) => { window.print = () => { (element as HTMLElement).dataset.printRequested = 'yes'; }; });
    if (phone) await openDialog.tap(); else await openDialog.press('Enter');
    await expect(printPage).toHaveAttribute('data-print-requested', 'yes');
    expect((await files()).length).toBe(count);
    const printed = await printPage.evaluate(async (element) => {
      const img = element.querySelector('img')!;
      const bytes = await fetch(img.src).then((r) => r.arrayBuffer());
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const css = [...document.querySelectorAll('style[media="print"]')].find((tag) => tag.textContent?.includes('#inflight-photo-print-page'))?.textContent;
      return { width: img.naturalWidth, height: img.naturalHeight, hash: [...new Uint8Array(hash)].join(','), css };
    });
    expect([printed.width, printed.height]).toEqual(crop ? [1000, 1000] : [1500, 1000]);
    expect(printed.css).toContain(crop ? 'size: 101.6mm 152.4mm' : 'size: 152.4mm 101.6mm');

    if (!phone && !crop) {
      // Render the actual application's print document; assert it contains one 6×4 page, with the photo and no text/UI.
      const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
      expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(1);
      expect(pdf).toContain('/MediaBox [0 0 432 288]');
      expect(pdf).toContain('/Subtype /Image');
    }

    await sheet.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(printPage).toHaveCount(0);
    await page.getByTestId('v3-share-save').click();
    count += 1;
    await expect.poll(async () => (await files()).length, { timeout: 60_000 }).toBe(count);
    expect((await files())[count - 1]).toBe(printed.hash);
    await context.setOffline(false);
  }
});
