import { expect, test, type Page } from '@playwright/test';
import { openEdit } from './v3-edit-helpers';

/**
 * Edit › Auto › Second opinion from the person's own AI, with a stand-in for a model on this computer (Ollama). Nothing
 * is sent before its own agreement; one press sends one small redrawn preview (no file name); the AI only suggests, held
 * to the allowed sliders and one small step; Apply is one Undo step; ignoring it changes nothing.
 */
async function pick(page: Page, group: 'light' | 'colour' | 'detail', label: string) {
  await page.getByRole('tab', { name: /^Adjust/ }).click();
  await page.getByTestId(`v3-adj-group-${group}`).click();
  const chips = page.getByTestId('v3-adj-chips');
  if (await chips.count()) await chips.getByRole('button', { name: new RegExp(`^${label}`) }).click();
}
const warmth = async (page: Page) => {
  await pick(page, 'colour', 'Warmth');
  return Number(await page.getByTestId('v3-adj-warmth').locator('input[type="range"]').inputValue());
};

test('Second opinion: its own agreement, one press, a bounded suggestion, Apply is one Undo step', async ({ page }) => {
  test.setTimeout(240_000);
  await page.route('**/*.onnx*', (route) => route.abort());
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('kestrel.ai.v1', JSON.stringify({ kind: 'openai', model: 'qwen2.5vl', baseUrl: 'http://localhost:11434/v1', consent: null }));
  });
  const asked: { messages: { content: { type: string; text?: string; image_url?: { url: string } }[] }[] }[] = [];
  await page.route('http://localhost:11434/v1/chat/completions', async (route) => {
    asked.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        summary: 'The photo looks a little cool and blue.',
        points: [{ issue: 'cast', detail: 'There is a slight blue tint.' }],
        // Warmth far beyond one small step, and a slider the AI may not touch.
        suggestion: { warmth: 1.5, clarity: 1 },
      }) } }] }),
    });
  });
  await openEdit(page, 1);

  const card = page.getByTestId('v3-second-opinion');
  await card.scrollIntoViewIfNeeded();
  await expect(card).toContainText('Nothing leaves your computer');
  await expect(card.getByTestId('v3-second-opinion-ask')).toHaveCount(0);
  expect(asked).toHaveLength(0);
  // With the keyboard (a toast such as "1 photo read" may sit over the bottom of the panel for a while).
  await card.getByTestId('v3-second-opinion-agree').press('Enter');
  await card.getByTestId('v3-second-opinion-ask').press('Enter');

  const result = card.getByTestId('v3-second-opinion-result');
  await expect(result).toContainText('a little cool');
  await expect(result).toContainText('Tint: There is a slight blue tint.');
  await expect(result.getByTestId('v3-second-opinion-changes').getByRole('listitem')).toHaveCount(1);
  await expect(result.getByTestId('v3-second-opinion-changes')).toContainText(/^Warmth: \+0\.(30|[0-2]\d)$/);
  expect(asked).toHaveLength(1);
  const content = asked[0].messages[0].content;
  const image = content.find((part) => part.type === 'image_url')?.image_url?.url ?? '';
  expect(image.startsWith('data:image/jpeg;base64,')).toBe(true);
  const text = content.find((part) => part.type === 'text')?.text ?? '';
  expect(text).toContain('Never describe, identify or name any person');
  expect(JSON.stringify(asked[0])).not.toContain('edit-1');

  // Nothing changed yet: the AI never edits by itself.
  const before = await warmth(page);
  await page.getByRole('tab', { name: /^Auto/ }).click();
  await card.getByTestId('v3-second-opinion-apply').press('Enter');
  await expect(card.getByTestId('v3-second-opinion-message')).toContainText('Applied');
  const after = await warmth(page);
  expect(after).toBeGreaterThan(before);
  expect(after - before).toBeLessThanOrEqual(0.3 + 1e-9);

  // One Undo step back to where it was.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => Number(await page.getByTestId('v3-adj-warmth').locator('input[type="range"]').inputValue())).toBeCloseTo(before, 2);
  expect(asked).toHaveLength(1);
});
