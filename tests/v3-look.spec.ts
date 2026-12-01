import { expect, test, type Page } from '@playwright/test';
import { openV3SettingsTab } from './v3-menu-helpers';

// Settings › Look (owner, 30 Nov 2026): Classic (V3 as designed), Clay, Tide and Graphite. Only colour, type, shape, depth
// and motion change. Checked here: the choice applies at once and survives a reload; every skin keeps readable text
// (WCAG AA 4.5:1) in both themes; calm / reduced motion turns skin motion off.

const LOOKS = [
  { value: 'clay', label: /^Clay/ },
  { value: 'tide', label: /^Tide/ },
  { value: 'graphite', label: /^Graphite/ },
] as const;

async function openSettings(page: Page) {
  const more = page.getByTestId('v3-more-menu');
  if (await more.isVisible()) await more.click();
  await page.getByTestId('v3-settings-button').click();
  await openV3SettingsTab(page, 'appearance');
}

async function open(page: Page) {
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
}

const root = (page: Page) => page.locator('.v3-root');

test('Look: each skin applies at once, is kept after a reload, and Classic goes back to V3 as designed', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  await expect(root(page)).not.toHaveAttribute('data-skin', /.*/);
  await openSettings(page);
  const look = page.getByRole('group', { name: 'Look' });
  await expect(look.getByRole('radio', { name: 'Classic' })).toBeChecked();

  for (const { value, label } of LOOKS) {
    await look.getByRole('radio', { name: label }).check();
    await expect(root(page)).toHaveAttribute('data-skin', value);
  }
  await page.reload();
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  await expect(root(page)).toHaveAttribute('data-skin', 'graphite');
  await openSettings(page);
  await expect(page.getByRole('group', { name: 'Look' }).getByRole('radio', { name: /^Graphite/ })).toBeChecked();
  await page.getByRole('group', { name: 'Look' }).getByRole('radio', { name: 'Classic' }).check();
  await expect(root(page)).not.toHaveAttribute('data-skin', /.*/);
  expect(errors).toEqual([]);
});

test('Look: text, muted words and the accent stay readable (4.5:1) on every surface, in every skin and both themes', async ({ page }) => {
  await open(page);
  const failures = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('.v3-root')!;
    const probe = document.createElement('span');
    el.appendChild(probe);
    const rgb = (token: string): [number, number, number, number] => {
      probe.style.color = `var(${token})`;
      const m = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
      return [m[0], m[1], m[2], m[3] ?? 1];
    };
    const lum = ([r, g, b]: number[]) => {
      const c = [r, g, b].map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const out: string[] = [];
    const before = { skin: el.getAttribute('data-skin'), theme: el.getAttribute('data-v2-theme') };
    for (const skin of ['clay', 'tide', 'graphite']) {
      for (const theme of ['dark', 'light']) {
        el.setAttribute('data-skin', skin);
        el.setAttribute('data-v2-theme', theme);
        for (const bg of ['--bg-app', '--bg-surface', '--bg-surface-raised', '--bg-surface-hover']) {
          const back = rgb(bg);
          for (const fg of ['--text-primary', '--text-secondary', '--text-muted', '--brand-accent']) {
            const r = ratio(rgb(fg), back);
            if (back[3] === 1 && r < 4.5) out.push(`${skin}/${theme}: ${fg} on ${bg} = ${r.toFixed(2)}`);
          }
        }
        const onAccent = ratio(rgb('--text-on-accent'), rgb('--brand-accent'));
        if (onAccent < 4.5) out.push(`${skin}/${theme}: --text-on-accent on --brand-accent = ${onAccent.toFixed(2)}`);
      }
    }
    probe.remove();
    if (before.skin) el.setAttribute('data-skin', before.skin); else el.removeAttribute('data-skin');
    if (before.theme) el.setAttribute('data-v2-theme', before.theme);
    return out;
  });
  expect(failures).toEqual([]);
});

test('Look: with reduced motion asked for, a skin adds no movement', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await openSettings(page);
  await page.getByRole('group', { name: 'Look' }).getByRole('radio', { name: /^Tide/ }).check();
  await expect(root(page)).toHaveAttribute('data-skin', 'tide');
  await expect(root(page)).toHaveAttribute('data-calm-motion', 'true');
  const durations = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.v3-root button')].slice(0, 20)
    .map((b) => getComputedStyle(b).transitionDuration).filter((d) => d.split(',').some((part) => parseFloat(part) > 0)));
  expect(durations).toEqual([]);
});
