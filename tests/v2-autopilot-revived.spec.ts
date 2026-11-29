import { test } from '@playwright/test';
import { dimSubjectPhoto, expect, newProject, photoStrip, previewOn, studio } from './goldenPath';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The background batch is the same on every layout.');
});

/**
 * A photo removed from the project and then imported again comes back under its old id. Its id is in the project before
 * the import's update lands (still marked removed), so a batch that waited only for the id stopped at once and silently
 * left the photo out. Synthetic photo, made in the page; models are refused, so nothing is downloaded.
 */
test('?v2 Auto-pilot edits a removed photo that is imported again (preview switch on)', async ({ page }) => {
  test.setTimeout(240_000);
  await previewOn(page, 'flight-batch');
  await page.route(/\.(onnx|ort)(\?|$)/, (route) => route.abort());
  await newProject(page, 'Autopilot brings back');
  const root = studio(page);
  const strip = photoStrip(page);
  const photo = await dimSubjectPhoto(page, 'dim-back.png');

  // The same file both times (name, size and date), dropped on the project as a folder import would bring it.
  const drop = () => root.evaluate((target, base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'dim-back.png', { type: 'image/png', lastModified: Date.UTC(2025, 5, 14, 6) }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, photo.buffer.toString('base64'));

  // First time in Solo, so nothing edits it.
  await root.getByTestId('flight-chip-solo').click();
  await drop();
  await expect(strip.getByRole('option')).toHaveCount(1, { timeout: 30_000 });

  // Set it aside and remove it.
  const tile = strip.getByRole('option').first();
  await tile.click({ button: 'right' });
  await root.getByRole('menu', { name: 'Photo actions' }).getByRole('menuitem', { name: 'Reject / set aside' }).click();
  await tile.click({ button: 'right' });
  await root.getByRole('menu', { name: 'Photo actions' }).getByRole('menuitem', { name: /^Remove/ }).click();
  await root.getByRole('alertdialog', { name: 'Remove this photo?' }).getByRole('button', { name: 'Remove' }).click();
  await expect(strip.getByRole('option')).toHaveCount(0);

  // Imported again under Auto-pilot: it is back, and the background batch edits it and says so in words.
  await root.getByTestId('flight-chip-autopilot').click();
  await expect(root.getByTestId('flight-chip').getByRole('radio', { name: /Auto-pilot/ })).toBeChecked();
  await drop();
  await expect(strip.getByRole('option')).toHaveCount(1, { timeout: 30_000 });
  await expect(page.getByText(/Auto-pilot changed: .*Exposure/).first()).toBeVisible({ timeout: 180_000 });
  const adjust = root.getByRole('button', { name: 'Adjust', exact: true }).first();
  if ((await adjust.getAttribute('aria-pressed')) !== 'true') await adjust.click();
  await root.getByRole('tab', { name: 'Advanced Edits' }).click();
  expect(Number(await root.getByRole('slider', { name: 'Exposure' }).inputValue())).toBeGreaterThan(0);
});
