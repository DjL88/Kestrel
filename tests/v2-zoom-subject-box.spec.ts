import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The 'Zoom to the detected subject' preview. Browser tests build with the subject stand-in, so the outline always
// runs; the test seam (zoomTargets.ts, stand-in builds only) withholds it, as on a device without the outline, so
// both sides of the switch can be seen. Only the view moves: nothing here is a judgement of focus or sharpness.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Desktop zoom bar.');
});

const WITHHOLD = 'kestrel.test.withhold-subject-outline';
const PREVIEW = 'kestrel.preview.subject-box-zoom.v1';

async function importSample(page: Page, previewOn: boolean) {
  await page.addInitScript(([withhold, preview, on]) => {
    localStorage.setItem(withhold as string, '1');
    if (on) localStorage.setItem(preview as string, '1'); else localStorage.removeItem(preview as string);
  }, [WITHHOLD, PREVIEW, previewOn] as const);
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel(/name/i).first().fill(previewOn ? 'Box zoom on' : 'Box zoom off');
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  const chooser = page.waitForEvent('filechooser');
  await root.getByRole('button', { name: /^Import/ }).first().click();
  // The repository's own sample photo of a kestrel on a perch.
  await (await chooser).setFiles([{ name: 'kestrel.jpg', mimeType: 'image/jpeg', buffer: readFileSync('public/v2-sample/kestrel.jpg') }]);
  await expect(root.getByRole('listbox', { name: 'Project photographs' }).getByRole('option')).toHaveCount(1, { timeout: 30000 });
  await expect(root.getByTestId('zoom-percent')).not.toHaveText('100%', { timeout: 30000 });
  return root;
}

test('?v2 without the subject outline and with the preview off, Zoom to eye still goes to the centre', async ({ page }) => {
  const root = await importSample(page, false);
  await root.getByTestId('zoom-percent').click();
  await expect(root.getByTestId('zoom-menu-eye')).toHaveText(/Zoom to centre/, { timeout: 60000 });
  await root.getByTestId('zoom-menu-eye').click();
  await expect(root.getByTestId('eye-note')).toContainText('No clear subject, so zoomed to the centre.');
});

test('?v2 without the subject outline and with the preview on, Zoom to eye uses the detected subject and never says the eye is certain', async ({ page }) => {
  const root = await importSample(page, true);
  const zoom = root.getByTestId('zoom-percent');
  await zoom.click();
  const item = root.getByTestId('zoom-menu-eye');
  const started = Date.now();
  await expect(item).toHaveAttribute('data-zoom-focus', /^(eye|subject)$/, { timeout: 60000 });
  const kind = await item.getAttribute('data-zoom-focus');
  test.info().annotations.push({ type: 'look-ahead', description: `${kind}, answered ${Date.now() - started} ms after the menu opened` });
  await expect(item).toHaveText(kind === 'eye' ? /Zoom to eye/ : /Zoom to subject/);
  await item.click();
  const note = root.getByTestId('eye-note');
  // A box-only eye is a 'possible' one: "Check it", never "Zoomed to the eye."
  await expect(note).toContainText(kind === 'eye' ? 'Zoomed to what looks most like the eye. Check it.' : 'No eye stood out clearly, so zoomed to the subject.', { timeout: 30000 });
  // Hold the note straight away (it closes itself after a few seconds unless it has focus), so the checks below read it.
  const dismiss = note.getByRole('button', { name: 'Dismiss' });
  await dismiss.focus();
  await expect(note).toBeVisible();
  await expect(note).not.toContainText('Zoomed to the eye.');
  await expect(zoom).not.toHaveText(/^Fit/);
  // Keyboard: the note can be dismissed from the keyboard, and the view stays where it went.
  await expect(dismiss).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(note).toHaveCount(0);
});
