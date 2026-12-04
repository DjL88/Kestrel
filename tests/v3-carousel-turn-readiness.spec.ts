import { expect, test, type Page } from '@playwright/test';
import { expectExportReady, toShare } from './v3-share-helpers';

async function changeFrame(page: Page, action: 'right' | 'whole') {
  const places = page.getByRole('navigation', { name: 'Places' });
  await places.getByRole('button', { name: /^Edit/ }).click();
  await page.getByRole('tab', { name: /^Frame/ }).click();
  await page.getByTestId(`v3-frame-${action}`).click();
  await page.getByTestId('v3-frame-done').click();
  await places.getByRole('button', { name: /^Export/ }).click();
}

test('Carousel explains a turned photo before starting a save that cannot make any files', async ({ page }) => {
  const errors = await toShare(page, 1);
  const save = page.getByTestId('v3-share-save');
  const notice = page.getByTestId('v3-carousel-save-unavailable');
  const carousel = page.getByTestId('v3-share-mode-carousel');
  await changeFrame(page, 'right');
  // Formats can still save the clean Your frame for this photo.
  await expectExportReady(page, 1, 60_000);
  await expect(save).toBeEnabled();
  await carousel.click();
  await expect(save).toBeDisabled();
  await expect(notice).toHaveText('Turned or straightened: Your frame only for now.');
  await expect(save).toHaveAccessibleDescription('Turned or straightened: Your frame only for now.');
  await expect(page.getByTestId('v3-share-progress')).toHaveCount(0);

  await changeFrame(page, 'whole');
  // Export remembers the Carousel tab, where Formats-only Save settings are not shown.
  await expect(carousel).toHaveAttribute('aria-selected', 'true');
  await expect(notice).toHaveCount(0);
  await expect(save).toBeEnabled();
  const downloads: string[] = [];
  page.on('download', (file) => downloads.push(file.suggestedFilename()));
  await save.click();
  await expect.poll(() => downloads.length, { timeout: 60_000 }).toBe(3);
  expect(errors).toEqual([]);
});
