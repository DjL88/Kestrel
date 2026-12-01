import { expect, test } from '@playwright/test';

// Ctrl/Cmd+K: search every command by name or key and run it (CommandSearch.tsx, rules in src/v3/ui/commandRanking.ts).

test('Ctrl+K opens the command search; typing finds a command by name or key; Enter runs it; Esc closes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });

  await page.keyboard.press('Control+k');
  const sheet = page.getByTestId('v3-command-search');
  await expect(sheet).toBeVisible();
  const box = page.getByTestId('v3-command-search-box');
  await expect(box).toBeFocused();
  // Every command that can run here is listed, with its key.
  await expect(page.getByTestId('v3-command-search-row').first()).toBeVisible();

  // By name, without case; the highlight is marked by state and shape (aria-selected, a tick), not colour alone.
  await box.fill('SETTINGS');
  const first = page.getByTestId('v3-command-search-row').first();
  await expect(first).toHaveAttribute('data-command', 'app.settings');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(first).toContainText('›');

  // A key on its own finds its command.
  await box.fill('?');
  await expect(page.getByTestId('v3-command-search-row').first()).toHaveAttribute('data-command', 'help.keys');

  // Nothing matching says so.
  await box.fill('qqqq nothing');
  await expect(page.getByTestId('v3-command-search-none')).toContainText('Nothing matches');

  // Esc closes without running anything.
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Enter runs the highlighted command once the search has closed: Settings opens.
  await page.keyboard.press('Control+k');
  await expect(box).toBeFocused();
  await box.fill('settings');
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('v3-settings')).toBeVisible();
  expect(errors).toEqual([]);
});
