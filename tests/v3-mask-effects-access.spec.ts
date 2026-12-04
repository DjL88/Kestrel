import { expect, test } from '@playwright/test';
import { openEdit, openMaskAdd } from './v3-edit-helpers';

test('selected Masks has one Effects group before overlay, with a shortcut from its name', async ({ page }, info) => {
  const phone = info.project.name === 'phone';
  if (phone) await page.setViewportSize({ width: 320, height: 667 });
  await openEdit(page, 1);
  await page.getByRole('tab', { name: /^Masks/ }).click();
  const jump = page.getByTestId('v3-mask-effects-jump');
  await expect(jump).toHaveCount(0);

  await openMaskAdd(page);
  await page.getByTestId('v3-mask-add-oval').click();
  const effects = page.getByRole('region', { name: 'Effects' });
  const overlay = page.getByTestId('v3-mask-show-overlay');
  await expect(overlay).toBeChecked();
  if (phone) await jump.tap(); else { await jump.focus(); await page.keyboard.press('Enter'); }
  await expect(effects.getByRole('heading', { name: 'Effects' })).toBeFocused();
  await expect(effects.getByRole('heading', { name: 'Effects' })).toBeInViewport();
  await expect(overlay).toBeChecked(); // navigation doesn't turn off the guide or apply an edit
  expect(await effects.evaluate((node) => {
    const detail = document.querySelector('[data-testid="v3-mask-group-detail"]')!;
    const guide = document.querySelector('[data-testid="v3-mask-show-overlay"]')!;
    return Boolean(detail.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      Boolean(node.compareDocumentPosition(guide) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);

  const blur = effects.getByTestId('v3-mask-motion-blur').locator('summary');
  if (phone) await blur.tap(); else { await page.keyboard.press('Tab'); await expect(blur).toBeFocused(); await page.keyboard.press('Enter'); }
  const amount = effects.getByTestId('v3-mask-motion-amount').getByRole('slider');
  await expect(amount).toHaveValue('0');
  await amount.press('ArrowRight');
  await expect(amount).toHaveValue('1');
  const colour = effects.getByTestId('v3-mask-colour-pop');
  await colour.selectOption('red');
  await expect(colour).toHaveValue('red');
  await expect(overlay).not.toBeChecked(); // existing behaviour: see the effect instead of tint
});
