import { expect, test, type Page } from '@playwright/test';
import { expectExportReady } from './v3-share-helpers';

async function openFringe(page: Page, phone: boolean) {
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  const panel = phone ? page.getByTestId('v3-edit-sheet') : page;
  const more = panel.getByRole('tab', { name: /^Tools/ });
  if (!await page.getByTestId('v3-lens-fringe').isVisible()) {
    await more.click();
    if (!await page.getByTestId('v3-lens-fringe').isVisible()) await page.getByTestId('v3-more-detail').click();
  }
  const disclosure = page.getByTestId('v3-lens-fringe').locator('summary');
  if (await page.getByTestId('v3-lens-fringe').getAttribute('open') === null) {
    if (phone) await disclosure.tap();
    else await disclosure.press('Enter');
  }
  await expect(page.getByRole('slider', { name: 'Purple fringe', exact: true })).toBeVisible();
}

test('lens colour controls undo, reopen and change the exported photo', async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === 'phone';
  await page.addInitScript(() => {
    const w = window as Window & { fringeExports?: number[] };
    // Use the real browser folder and saved project, without a native picker prompt in CI.
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, value: async () => {
      return [await (await navigator.storage.getDirectory()).getFileHandle('fringe.jpg')];
    } });
    Object.defineProperty(window, 'showDirectoryPicker', {
      configurable: true, value: () => navigator.storage.getDirectory(),
    });
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    w.fringeExports = [];
    document.addEventListener('click', (event) => {
      const link = event.target;
      if (!(link instanceof HTMLAnchorElement) || !link.download.endsWith('.jpg') || !link.href.startsWith('blob:')) return;
      event.preventDefault();
      void fetch(link.href).then((result) => result.blob()).then(async (blob) => {
        const img = await createImageBitmap(blob);
        const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height;
        const g = canvas.getContext('2d')!;
        g.drawImage(img, 0, 0);
        img.close();
        // Read the actual JPEG's pixels at the artificial purple strip, not a preview or a filename.
        const values = g.getImageData(Math.round(canvas.width * (287 / 960)), Math.round(canvas.height / 2), 1, 1).data;
        w.fringeExports!.push(Math.max(values[0], values[1], values[2]) - Math.min(values[0], values[1], values[2]));
      });
    });
  });
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 960; c.height = 640;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f5f5f5'; g.fillRect(0, 0, 960, 640);
    g.fillStyle = '#0b0b0b'; g.fillRect(288, 0, 352, 640);
    g.fillStyle = '#a12aea'; g.fillRect(286, 0, 4, 640);
    const blob = await new Promise<Blob>((done) => c.toBlob((b) => done(b!), 'image/jpeg', 1));
    const file = await (await navigator.storage.getDirectory()).getFileHandle('fringe.jpg', { create: true });
    const sink = await file.createWritable();
    await sink.write(blob);
    await sink.close();
  });
  await page.getByTestId('v3-add-photos').click();
  const edit = () => page.getByRole('button', { name: /^Edit 1 picks?\b/ }).click({ timeout: 60_000 });
  await edit();
  await openFringe(page, phone);

  const purple = page.getByRole('slider', { name: 'Purple fringe', exact: true });
  const red = page.getByRole('slider', { name: 'Red / cyan edges', exact: true });
  await expect(purple).toHaveValue('0');
  await expect(red).toHaveValue('0');
  await purple.press('End');
  await expect(purple).toHaveValue('100');
  await red.press('Home');
  await expect(red).toHaveValue('-100');
  await page.getByTestId('v3-undo').click();
  await expect(red).toHaveValue('0');
  await expect(purple).toHaveValue('100');
  await page.getByTestId('v3-undo').click();
  await expect(purple).toHaveValue('0');

  const exportJpeg = async (nth: number) => {
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Export/ }).click();
    await expectExportReady(page, 1, 60_000);
    await page.getByTestId(nth === 1 ? 'v3-share-save' : 'v3-share-save-again').click();
    await expect(page.getByTestId('v3-share-progress')).toContainText('Saved 1 file from 1 photo', { timeout: 30_000 });
    const read = () => page.evaluate(() => (window as Window & { fringeExports?: number[] }).fringeExports ?? []);
    await expect.poll(async () => (await read()).length, { timeout: 30_000 }).toBe(nth);
    return (await read())[nth - 1];
  };
  const before = await exportJpeg(1);
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: /^Edit/ }).click();
  await openFringe(page, phone);
  await purple.press('End');
  await expect(purple).toHaveValue('100');
  await expect(page.getByText('Photo changes saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  const after = await exportJpeg(2);
  expect(before, 'the original export has a visible purple edge').toBeGreaterThan(35);
  expect(after, 'the corrected export has less purple at the same edge').toBeLessThan(before - 20);

  await page.reload();
  await page.getByTestId('v3-project').locator('.v3-project-open').click();
  await edit();
  await openFringe(page, phone);
  await expect(purple).toHaveValue('100');
  await expect(red).toHaveValue('0');
});
