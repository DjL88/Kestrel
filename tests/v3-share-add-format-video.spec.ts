import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

test('Add a format offers Video without creating a still format or starting an export', async ({ page }, info) => {
  if (info.project.name === 'phone') await page.setViewportSize({ width: 320, height: 667 });
  await page.addInitScript(() => {
    const tracked = window as Window & { videoEncoderCreations?: number };
    tracked.videoEncoderCreations = 0;
    const encoder = globalThis.VideoEncoder;
    if (typeof encoder === 'function') Object.defineProperty(globalThis, 'VideoEncoder', {
      configurable: true,
      value: new Proxy(encoder, {
        construct(target, args, newTarget) {
          tracked.videoEncoderCreations! += 1;
          return Reflect.construct(target, args, newTarget);
        },
      }),
    });
  });
  await toShare(page, 1);
  const formats = page.getByTestId('v3-share-mode-formats');
  const video = page.getByTestId('v3-share-mode-video');
  const save = page.getByTestId('v3-share-save');
  const saveName = await save.textContent();
  const add = page.getByTestId('v3-share-add').first();
  const sheet = page.getByTestId('v3-share-add-sheet');
  let downloads = 0;
  page.on('download', () => { downloads += 1; });
  await expect(page.getByTestId('v3-share-video-card')).toHaveCount(0);
  await add.click();
  const choice = sheet.getByRole('button', { name: 'Video', exact: true });
  await expect(choice).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Collage', exact: true })).toHaveCount(0);
  if (info.project.name === 'phone') await choice.tap();
  else await choice.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(video).toHaveAttribute('aria-selected', 'true');
  await expect(video).toBeFocused();
  await expect(page.getByTestId('v3-share-video')).toBeVisible();
  await expect(page.getByTestId('v3-video-style-picksSlideshow')).toBeVisible();
  await expect(page.getByTestId('v3-video-on-formats')).toBeChecked();
  await formats.click();
  await expect(save).toHaveText(saveName!);
  const card = page.getByTestId('v3-share-video-card');
  await expect(card).toBeVisible();
  await card.click();
  await expect(video).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('v3-video-on-formats')).toBeChecked();
  expect(await page.evaluate(() => (window as Window & { videoEncoderCreations?: number }).videoEncoderCreations)).toBe(0);
  expect(downloads).toBe(0);
});
