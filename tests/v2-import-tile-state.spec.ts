import { expect, test, type Page } from '@playwright/test';

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'The tile states are the same on every layout.');
});

/**
 * A photo the running import has just added says Importing (in words) until its thumbnail arrives, never Ready. The
 * import stored its photos under other ids than the ones the tiles were checked against, so they all said Ready.
 * Synthetic photos; every read is slowed so the import is still running while the first photos are on screen.
 */
const COUNT = 30;

async function slowReads(page: Page) {
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function (this: Blob) {
      if ((window as unknown as { __slowReads?: boolean }).__slowReads) await new Promise((r) => setTimeout(r, 150));
      return read.call(this);
    };
  });
}

async function newProject(page: Page, name: string) {
  await page.goto('/?v2');
  const root = page.locator('.inflight-v2');
  await root.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill(name);
  await page.getByRole('dialog').getByRole('button', { name: /create|start|new project/i }).last().click();
  await root.getByRole('button', { name: 'Import', exact: true }).first().waitFor();
  return root;
}

/** Drop COUNT distinct synthetic JPEGs, taken ten minutes apart so none is grouped into a burst. */
async function dropPhotos(page: Page) {
  await page.locator('.inflight-v2').evaluate(async (target, count) => {
    (window as unknown as { __slowReads?: boolean }).__slowReads = true;
    const transfer = new DataTransfer();
    for (let n = 0; n < count; n += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 427;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = `hsl(${(n * 47) % 360} 60% 50%)`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fff';
      ctx.font = '96px sans-serif';
      ctx.fillText(String(n + 1), 40, 200);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.9));
      const name = `DSC_${String(n + 1).padStart(4, '0')}.jpg`;
      transfer.items.add(new File([blob], name, { type: 'image/jpeg', lastModified: Date.UTC(2025, 5, 14, 6) + n * 600_000 }));
    }
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, COUNT);
}

test('?v2 photos still arriving say Importing in words until their thumbnail shows, and nothing says it afterwards', async ({ page }) => {
  test.setTimeout(180_000);
  await slowReads(page);
  const root = await newProject(page, 'Tile states while importing');
  const strip = root.getByRole('listbox', { name: 'Project photographs' });
  const options = strip.getByRole('option');

  // Every change to the page is checked, so a tile that says Importing for one frame only is still seen.
  await page.evaluate(() => {
    const seen = { importing: 0, photosWhenSeen: -1 };
    (window as unknown as { __tileStates: typeof seen }).__tileStates = seen;
    const look = () => {
      const tiles = [...document.querySelectorAll('[aria-label="Project photographs"] [role="option"]')];
      const importing = tiles.filter((tile) => tile.textContent?.includes('Importing')).length;
      seen.importing = Math.max(seen.importing, importing);
      if (importing && seen.photosWhenSeen < 0) seen.photosWhenSeen = tiles.length;
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  await dropPhotos(page);
  await expect(options).toHaveCount(COUNT, { timeout: 120_000 });
  const seen = await page.evaluate(() => (window as unknown as { __tileStates: { importing: number; photosWhenSeen: number } }).__tileStates);
  expect(seen.importing, 'a photo the import had just added said Importing while its thumbnail was on its way').toBeGreaterThan(0);
  expect(seen.photosWhenSeen, 'it said so while the import was still running').toBeLessThan(COUNT);

  // Once the import has finished and every thumbnail shows, no tile says Importing.
  await expect.poll(() => strip.evaluate((list) => [...list.querySelectorAll('[role="option"] img')]
    .filter((img) => (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0).length), { timeout: 60_000 }).toBe(COUNT);
  await expect(strip.getByText('Importing', { exact: true })).toHaveCount(0);
});
