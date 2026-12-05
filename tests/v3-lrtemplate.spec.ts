import { expect, test } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

// Lightroom .lrtemplate import (Lightroom Classic parity): the same mapper as .xmp presets, and the message names what
// was applied and what was not (never a claim of full fidelity). Synthetic preset text; the file is only read.

const TEMPLATE = `s = {
	id = "TEST",
	title = "Synthetic Warm",
	type = "Develop",
	value = {
		settings = {
			ProcessVersion = "11.0",
			Exposure2012 = 0.4,
			Clarity2012 = 10,
			ToneCurvePV2012 = { 0, 0, 255, 255, },
		},
	},
	version = 0,
}`;

test('a .lrtemplate preset applies the mapped sliders and names what was applied and skipped', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openEdit(page, 1);
  await page.getByTestId('v3-lr-preset-input').setInputFiles({ name: 'warm.lrtemplate', mimeType: 'text/plain', buffer: Buffer.from(TEMPLATE) });
  const note = page.getByText(/Applied Synthetic Warm/).first();
  await expect(note).toBeVisible({ timeout: 15_000 });
  await expect(note).toContainText('Not applied: Clarity2012, ToneCurvePV2012');
  await expect(note).toContainText('Applied from the file: Exposure2012');
  expect(errors).toEqual([]);
});
