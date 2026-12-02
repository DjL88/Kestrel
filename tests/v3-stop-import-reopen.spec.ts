import { expect, test } from '@playwright/test';

for (const stop of [true, false]) {
  test(stop ? 'Stop keeps completed photos but does not load unfinished additions when the project reopens'
    : 'reopening after an interruption without Stop keeps the entire selection', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === 'phone', 'Uses browser folder handles');
    await page.addInitScript(() => {
      const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('Test shoot');
      const pickers = window as unknown as Record<string, unknown>;
      pickers.showDirectoryPicker = folder;
      pickers.showOpenFilePicker = async () => {
        const dir = await folder();
        return Promise.all(['complete.jpg', 'unfinished.jpg'].map((name) => dir.getFileHandle(name)));
      };
      const getFile = FileSystemFileHandle.prototype.getFile;
      let lateReads = 0;
      FileSystemFileHandle.prototype.getFile = function () {
        // The picker reads metadata once first. Hold the engine's later read, not the picker.
        if (this.name === 'unfinished.jpg' && sessionStorage.getItem('hold-import') === 'yes' && ++lateReads > 1) {
          document.documentElement.dataset.importHeld = 'yes';
          return new Promise<File>(() => {});
        }
        return getFile.call(this);
      };
    });
    await page.goto('/v3.html');
    await expect(page.getByTestId('v3-heading')).toBeVisible();
    await page.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Test shoot', { create: true });
      const canvas = document.createElement('canvas');
      canvas.width = 128; canvas.height = 128;
      const ctx = canvas.getContext('2d')!;
      for (const [name, colour] of [['complete.jpg', '#294168'], ['unfinished.jpg', '#b15a34']]) {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, 128, 128);
        const image = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/jpeg'));
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(image);
        await writable.close();
      }
      sessionStorage.setItem('hold-import', 'yes');
    });
    await page.getByTestId('v3-add-photos').click();
    await expect(page.locator('html')).toHaveAttribute('data-import-held', 'yes');
    const finished = page.getByRole('option', { name: /complete\.jpg/ });
    await expect(finished).toBeVisible();
    await expect(finished.locator('img')).toBeVisible();
    const counts = page.locator('.v3-topbar');
    if (stop) {
      await page.getByTestId('v3-jobs-toggle').click();
      await page.getByTestId('v3-running-job').filter({ hasText: /Reading your photos/ }).getByTestId('v3-job-stop').click();
      await page.getByTestId('v3-job-stop-yes').click();
      await expect(counts).toContainText('1 photos ·');
    }
    await page.evaluate(() => sessionStorage.removeItem('hold-import'));
    await page.reload();
    await page.getByTestId('v3-project').locator('.v3-project-open').click();
    await expect(finished).toBeVisible();
    await expect(counts).toContainText(stop ? '1 photos ·' : '2 photos ·', { timeout: 4_000 });
    const names = await page.evaluate(async () => {
      const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('Test shoot');
      const out: string[] = [];
      for await (const name of folder.keys()) out.push(name);
      return out.sort();
    });
    expect(names).toEqual(['complete.jpg', 'unfinished.jpg']);
  });
}
