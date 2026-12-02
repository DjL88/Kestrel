import { expect, test } from '@playwright/test';
import { toShare } from './v3-share-helpers';

/**
 * Share › Share this project on your Google Drive (owner decision, 1 Dec 2026) is off until the owner turns on the
 * server's `collaboration` switch, and this build has no server. So Share must look exactly as before: no button, no
 * note, and not one request to Google or to InFlight's server for it. The share itself (folder, previews, project file,
 * people list, Google's invitation and refusals) is covered by src/providers/driveShareGoogle.test.ts.
 */
test('Share on your Google Drive stays hidden while it is switched off, and asks nobody', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('googleapis.com/drive') || url.includes('/v1/me/drive-collab') || url.includes('/v1/relay')) asked.push(url);
  });
  const errors = await toShare(page, 1);
  await expect(page.getByTestId('v3-share-mode-formats')).toBeVisible();
  await expect(page.getByTestId('v3-drive-share-open')).toHaveCount(0);
  await expect(page.getByTestId('v3-drive-share-not-pro')).toHaveCount(0);
  await expect(page.getByTestId('v3-drive-share-connect')).toHaveCount(0);
  expect(asked).toEqual([]);
  expect(errors).toEqual([]);
});
