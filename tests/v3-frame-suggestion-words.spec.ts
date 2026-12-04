import { expect, test } from '@playwright/test';

test('Auto level describes a suggested turn before Done applies it', async ({ page }) => {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible();
  const drawing = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#e6e9ec';
    ctx.fillRect(0, 0, 1200, 800);
    ctx.strokeStyle = '#182028';
    ctx.lineWidth = 14;
    for (let y = 150; y <= 650; y += 100) {
      ctx.beginPath();
      ctx.moveTo(80, y);
      ctx.lineTo(1120, y + 85);
      ctx.stroke();
    }
    return canvas.toDataURL('image/jpeg', 0.96).split(',')[1];
  });
  await page.getByTestId('v3-add-input').setInputFiles({ name: 'tilted-lines.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(drawing, 'base64') });
  await page.getByTestId('v3-edit-best').click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
  await page.getByRole('tab', { name: /^Frame/ }).click();
  const apply = page.getByTestId('v3-frame-done');
  await expect(apply).toBeDisabled();
  await page.getByTestId('v3-frame-auto-level').click();
  await expect(page.getByTestId('v3-message').filter({ hasText: /^Suggested turn:/ })).toContainText('Select Done to apply.');
  await expect(page.getByTestId('v3-frame-pending')).toBeVisible();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByTestId('v3-frame-pending')).toHaveCount(0);
});
