import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Edit › More tools (package P6b): point curve, colour mixer, spot heal, Detail at 100% and Copy to similar.
// Photos are drawn here (synthetic, no one's photo) and carry a small EXIF block (camera and capture time) written here,
// so "Copy to similar" has something true to match on.

const SHOTS = process.env.P6B_SHOTS ?? '';
const T0 = Date.UTC(2026, 10, 30, 9, 0, 0);
/** tools-1 and tools-2: same camera, 5 minutes apart. tools-3: same camera, two hours later (not similar). */
const SHOOT = [
  { name: 'tools-1.jpg', takenAt: T0 },
  { name: 'tools-2.jpg', takenAt: T0 + 5 * 60_000 },
  { name: 'tools-3.jpg', takenAt: T0 + 2 * 3_600_000 },
];
/** A small bright spot on the dark ground, for the heal test (fractions of the picture). */
const DOT = { fx: 0.2, fy: 0.78 };

function exifSegment(takenAt: number): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0');
  const d = new Date(takenAt);
  const stamp = `${d.getUTCFullYear()}:${pad(d.getUTCMonth() + 1)}:${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const ascii = (text: string) => Buffer.from(`${text}\0`, 'latin1');
  type Entry = [number, number, Buffer | number];
  const ifd0: Entry[] = [[0x010f, 2, ascii('SYNTHETIC')], [0x0110, 2, ascii('Tools Z')], [0x0132, 2, ascii(stamp)], [0x8769, 4, 0]];
  const exif: Entry[] = [[0x9003, 2, ascii(stamp)]];
  const ifdSize = (entries: Entry[]) => 2 + entries.length * 12 + 4;
  const dataSize = (entries: Entry[]) => entries.reduce((sum, [, type, value]) => sum + (type === 2 && (value as Buffer).length > 4 ? (value as Buffer).length + ((value as Buffer).length % 2) : 0), 0);
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0) + dataSize(ifd0);
  ifd0[3][2] = exifOffset;
  const tiff = Buffer.alloc(exifOffset + ifdSize(exif) + dataSize(exif));
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(ifd0Offset, 4);
  const writeIfd = (entries: Entry[], offset: number) => {
    tiff.writeUInt16BE(entries.length, offset);
    let data = offset + ifdSize(entries);
    entries.forEach(([tag, type, value], i) => {
      const at = offset + 2 + i * 12;
      tiff.writeUInt16BE(tag, at);
      tiff.writeUInt16BE(type, at + 2);
      if (type === 2) {
        const bytes = value as Buffer;
        tiff.writeUInt32BE(bytes.length, at + 4);
        if (bytes.length <= 4) bytes.copy(tiff, at + 8);
        else { tiff.writeUInt32BE(data, at + 8); bytes.copy(tiff, data); data += bytes.length + (bytes.length % 2); }
      } else {
        tiff.writeUInt32BE(1, at + 4);
        tiff.writeUInt32BE(value as number, at + 8);
      }
    });
    tiff.writeUInt32BE(0, offset + 2 + entries.length * 12);
  };
  writeIfd(ifd0, ifd0Offset);
  writeIfd(exif, exifOffset);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([head, body]);
}

function withExif(jpeg: Buffer, takenAt: number): Buffer {
  let at = 2;
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + jpeg.readUInt16BE(4);
  return Buffer.concat([jpeg.subarray(0, at), exifSegment(takenAt), jpeg.subarray(at)]);
}

async function openTools(page: Page) {
  if (SHOTS) {
    const phone = (page.viewportSize()?.width ?? 1280) < 600;
    await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  }
  await page.goto('/v3.html');
  await expect(page.getByTestId('v3-heading')).toBeVisible({ timeout: 30_000 });
  const pictures = await page.evaluate(({ n, dot }) => Array.from({ length: n }, (_, i) => {
    const width = 1200, height = 800;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d')!;
    const ground = g.createLinearGradient(0, height * 0.35, 0, height);
    ground.addColorStop(0, '#3a4a66'); ground.addColorStop(1, '#2a3550');
    g.fillStyle = ground; g.fillRect(0, 0, width, height);
    const sky = g.createLinearGradient(0, 0, 0, height * 0.36);
    sky.addColorStop(0, '#7fa6d8'); sky.addColorStop(1, '#c9d8ea');
    g.fillStyle = sky; g.fillRect(0, 0, width, height * 0.36);
    // A warm, detailed subject a little off centre (orange and red, for the mixer), and green grass.
    const cx = width * (0.38 + 0.14 * i), cy = height * (0.5 + 0.06 * i);
    g.fillStyle = '#c0602a'; g.beginPath(); g.ellipse(cx, cy, width * 0.12, height * 0.14, 0, 0, Math.PI * 2); g.fill();
    for (let k = 0; k < 400; k += 1) {
      g.fillStyle = k % 2 ? '#e08a3c' : '#5a2a12';
      g.fillRect(cx - width * 0.1 + ((k * 37) % (width * 0.2)), cy - height * 0.1 + ((k * 53) % (height * 0.2)), 3, 3);
    }
    g.fillStyle = '#4c8a3a'; g.fillRect(width * 0.6, height * 0.85, width * 0.4, height * 0.15);
    // A small bright spot of dust on the plain ground.
    g.fillStyle = '#ffffff'; g.beginPath(); g.arc(width * dot.fx, height * dot.fy, 7, 0, Math.PI * 2); g.fill();
    return canvas.toDataURL('image/jpeg', 0.93).split(',')[1];
  }), { n: SHOOT.length, dot: DOT });
  await page.getByTestId('v3-add-input').setInputFiles(pictures.map((data, i) => ({
    name: SHOOT[i].name, mimeType: 'image/jpeg', buffer: withExif(Buffer.from(data, 'base64'), SHOOT[i].takenAt),
  })));
  await expect(page.getByTestId('v3-tile')).toHaveCount(SHOOT.length, { timeout: 60_000 });
  // Keep all three (keeps go into "Edit my best" first), so every photo is a pick however bursts are grouped.
  for (let i = 0; i < SHOOT.length; i += 1) {
    await page.getByTestId('v3-tile').nth(i).focus();
    await page.keyboard.press('p');
  }
  // Every photo measured before starting, so all three are picks.
  await page.getByRole('button', { name: new RegExp(`^Edit ${SHOOT.length} picks?\\b`) }).click({ timeout: 60_000 });
  await expect(page.getByTestId('v3-edit')).toBeVisible();
  await expect(page.getByTestId('v3-edit-position')).toContainText(`of ${SHOOT.length}`);
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
}

/** Go to a pick by its file name (the position line carries it). */
async function goToPhoto(page: Page, name: string) {
  const prev = page.getByTestId('v3-edit-prev');
  if (await prev.isVisible()) {
    while (await prev.isEnabled()) await prev.click();
    for (let i = 0; i < SHOOT.length; i += 1) {
      if (((await page.getByTestId('v3-edit-position').textContent()) ?? '').includes(name)) break;
      await page.getByTestId('v3-edit-next').click();
    }
  } else if (!((await page.getByTestId('v3-edit-position').textContent()) ?? '').includes(name)) {
    // A phone's Edit top bar has no arrows (#2197): the up/down swipe and the ▦ Picks grid move between picks.
    await page.getByTestId('v3-picks-open').click();
    await page.getByTestId('v3-picks-grid').locator('.v3-pick').filter({ hasText: name }).click();
  }
  await expect(page.getByTestId('v3-edit-position')).toContainText(name);
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 90_000 });
}

async function openMore(page: Page) {
  await page.getByRole('tab', { name: /^Tools/ }).click();
  await expect(page.getByTestId('v3-more-tools')).toBeVisible();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  const phone = (page.viewportSize()?.width ?? 1280) < 600;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${phone ? 'phone' : 'desktop'}-${name}.png`) });
}

/**
 * The engine folds changes of the same control made within 700 ms of each other into one Undo step (UndoHistory's
 * window, so a held key is one step). A person's separate releases are further apart; the tests wait the same way.
 */
const SEPARATE = 800;

const exactSeq = async (page: Page) => Number(await page.getByTestId('v3-exact-layer').getAttribute('data-seq'));

test('More lists the tools; the curve point moves with the keyboard, one Undo step per release, Esc goes back', async ({ page }) => {
  test.setTimeout(240_000);
  await openTools(page);
  await openMore(page);
  // Styles, Tone curve, Colour mixer, Colour grading, Effects, Spot heal, Detail at 100%, History, Copy to similar.
  await expect(page.getByTestId('v3-more-tools').getByRole('button')).toHaveCount(9);
  await shot(page, 'more-list');

  await page.getByTestId('v3-more-curve').click();
  const curve = page.getByTestId('v3-curve');
  await expect(curve).toHaveAttribute('data-points', '[[0,0],[1,1]]');
  await page.getByTestId('v3-curve-add').click();
  await expect(page.getByTestId('v3-curve-point')).toHaveCount(3);
  await expect(page.getByRole('tab', { name: /^Tools/ })).toContainText('Changed', { timeout: 30_000 });

  const middle = page.getByTestId('v3-curve-point').nth(1);
  await middle.focus();
  const position = await page.getByTestId('v3-edit-position').textContent();
  await page.waitForTimeout(SEPARATE);
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(SEPARATE);
  await page.keyboard.press('Shift+ArrowUp');
  await expect(curve).toHaveAttribute('data-points', '[[0,0],[0.5,0.56],[1,1]]');
  await expect(middle).toHaveAttribute('aria-valuetext', 'in 50, out 56');
  // The arrows moved the point, never the photo.
  await expect(page.getByTestId('v3-edit-position')).toHaveText(position ?? '');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await shot(page, 'curve');

  // Undo takes back one release (the Shift+ArrowUp), not the whole curve.
  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Control+z');
  await expect(curve).toHaveAttribute('data-points', '[[0,0],[0.5,0.51],[1,1]]');

  // The In and Out fields place the point by keyboard only.
  await page.getByTestId('v3-curve-out').fill('40');
  await page.getByTestId('v3-curve-out').press('Enter');
  await expect(curve).toHaveAttribute('data-points', '[[0,0],[0.5,0.4],[1,1]]');

  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('v3-more-tools')).toBeVisible();
  await expect(page.getByTestId('v3-more-curve')).toBeFocused();
  await expect(page.getByTestId('v3-more-curve')).toContainText('Changed');
});

test('Colour mixer: eight named colours; End goes to the top, Backspace back to 0, each release one step', async ({ page }) => {
  test.setTimeout(240_000);
  await openTools(page);
  await openMore(page);
  await page.getByTestId('v3-more-mixer').click();
  const bands = page.getByTestId('v3-mixer-band');
  await expect(bands).toHaveCount(8);
  await expect(bands.nth(1)).toContainText('Orange');
  await bands.nth(1).click();
  await expect(bands.nth(1)).toHaveAttribute('aria-checked', 'true');

  const saturation = page.getByTestId('v3-mixer-saturation');
  await saturation.focus();
  await page.keyboard.press('End');
  await expect(saturation).toHaveValue('100');
  await expect(bands.nth(1)).toHaveAttribute('aria-label', 'Orange, changed', { timeout: 30_000 });
  await expect(page.getByRole('tab', { name: /^Tools/ })).toContainText('Changed');
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await shot(page, 'mixer');

  await saturation.focus();
  await page.waitForTimeout(SEPARATE);
  await page.keyboard.press('Home');
  await expect(saturation).toHaveValue('-100');
  await page.waitForTimeout(SEPARATE);
  await page.keyboard.press('Backspace');
  await expect(saturation).toHaveValue('0');
  await expect(bands.nth(1)).toHaveAttribute('aria-label', 'Orange', { timeout: 30_000 });

  // Undo brings back the -100 release.
  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Control+z');
  await expect(saturation).toHaveValue('-100');
});

test('Spot heal: a spot placed by keyboard covers the dust in the exact picture; Next source and Remove work', async ({ page }) => {
  test.setTimeout(240_000);
  await openTools(page);
  await openMore(page);
  await page.getByTestId('v3-more-heal').click();
  await expect(page.getByTestId('v3-heal-none')).toBeVisible();

  const brightness = () => page.getByTestId('v3-exact-layer').evaluate((canvas: HTMLCanvasElement, dot) => {
    const g = canvas.getContext('2d')!;
    const px = g.getImageData(Math.round(canvas.width * dot.fx), Math.round(canvas.height * dot.fy), 1, 1).data;
    return (px[0] + px[1] + px[2]) / 3;
  }, DOT);
  // Read the dust only once the exact picture is on the canvas. Read earlier, the canvas is still blank (0), and the
  // check below then wanted the healed spot darker than -40: it failed every time the exact picture came late (on CI,
  // and always on a branch that delivers it later), though the heal itself worked (67 against the dust's ~250).
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect.poll(brightness, { message: 'the dust shows in the exact picture', timeout: 60_000 }).toBeGreaterThan(150);
  const before = await brightness();

  await page.getByTestId('v3-heal-add').click();
  await expect(page.getByTestId('v3-heal-spot')).toHaveCount(1);
  const seq = await exactSeq(page);
  await page.getByTestId('v3-heal-x').fill(String(DOT.fx * 100));
  await page.getByTestId('v3-heal-x').press('Enter');
  await page.getByTestId('v3-heal-y').fill(String(DOT.fy * 100));
  await page.getByTestId('v3-heal-y').press('Enter');
  await expect(page.getByTestId('v3-heal-spot')).toContainText('20% across, 78% down');
  await expect.poll(() => exactSeq(page), { timeout: 60_000 }).toBeGreaterThan(seq);
  await expect(page.getByTestId('v3-render-state')).toHaveAttribute('data-render', 'exact', { timeout: 60_000 });
  await expect.poll(brightness, { timeout: 60_000 }).toBeLessThan(before - 40);
  await expect(page.getByRole('tab', { name: /^Tools/ })).toContainText('Changed');
  await shot(page, 'heal');

  await page.getByTestId('v3-heal-next').click();
  await expect(page.getByTestId('v3-heal-spot')).toContainText(/Source 2 of \d|Source beside it, not measured/);
  await page.getByTestId('v3-heal-remove').click();
  await expect(page.getByTestId('v3-heal-none')).toBeVisible();
});

test('Spot heal: select an existing repair without duplicating it and show only its actions', async ({ page }, info) => {
  await openTools(page);
  await openMore(page);
  await page.getByTestId('v3-more-heal').click();
  const add = page.getByTestId('v3-heal-add');
  const rows = page.getByTestId('v3-heal-spot');
  const guides = page.getByTestId('v3-heal-spot-guide');
  const first = rows.first().getByRole('button');
  const second = rows.last().getByRole('button');
  await add.click();
  const x = page.getByTestId('v3-heal-x');
  await x.fill('32');
  await x.press('Enter');
  await add.click();
  await expect(rows).toHaveCount(2);
  await expect(guides).toHaveCount(2);
  await expect(guides.last()).toHaveAttribute('data-current', 'yes');
  await expect(page.getByTestId('v3-heal-source-guide')).toBeVisible();
  await expect(page.getByTestId('v3-heal-remove')).toHaveCount(1);
  await expect(page.getByTestId('v3-heal-next')).toHaveCount(1);
  await expect(second).toHaveAttribute('aria-pressed', 'true');

  await page.waitForTimeout(SEPARATE); // Avoid grouping the nudge with creation in history.
  await first.press('ArrowRight');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(x).not.toHaveValue('32');
  await expect(second).toContainText('50% across, 50% down');
  await expect(guides.first()).toHaveAttribute('data-current', 'yes');
  await page.getByTestId('v3-tool-back').focus();
  await page.keyboard.press('Control+z');
  await expect(x).toHaveValue('32');

  if (info.project.name === 'desktop') {
    await second.click();
    const canvas = page.locator('[data-testid="v3-edit-canvas"] .v3-canvas-content[role="img"]');
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.32, box.y + box.height * 0.5);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(rows).toHaveCount(2);
  }

  await page.getByTestId('v3-tool-back').click();
  await expect(page.getByTestId('v3-heal-guides')).toHaveCount(0);
});

test('Copy to similar: same camera within 15 minutes, asks first, then the similar photo has the edit and the other not', async ({ page }) => {
  test.setTimeout(300_000);
  await openTools(page);
  await goToPhoto(page, 'tools-1.jpg');
  await openMore(page);
  await page.getByTestId('v3-more-curve').click();
  await page.getByTestId('v3-curve-gentle').click();
  await page.getByTestId('v3-tool-back').click();
  await page.getByTestId('v3-more-copy').click();
  await expect(page.getByTestId('v3-copy-count')).toHaveText('1 similar photo');
  await expect(page.getByTestId('v3-copy-list')).toContainText('tools-2.jpg');
  await expect(page.getByTestId('v3-copy-list')).not.toContainText('tools-3.jpg');
  await page.getByTestId('v3-copy-start').click();
  await expect(page.getByTestId('v3-copy-confirm')).toContainText('Copy this edit to 1 photos?');
  await shot(page, 'copy-ask');
  await page.getByTestId('v3-copy-yes').click();
  await expect(page.getByTestId('v3-copy-done')).toHaveText('Copied to 1. Undo works on each.');

  await goToPhoto(page, 'tools-2.jpg');
  await expect(page.getByRole('tab', { name: /^Tools/ })).toContainText('Changed');
  await goToPhoto(page, 'tools-3.jpg');
  await expect(page.getByRole('tab', { name: /^Tools/ })).not.toContainText('Changed');
});

test('Detail at 100% opens the photo at 100% round the subject', async ({ page }) => {
  test.setTimeout(240_000);
  await openTools(page);
  await openMore(page);
  await page.getByTestId('v3-more-detail').click();
  await page.getByTestId('v3-detail-show').click();
  await expect(page.getByTestId('v3-zoom-level')).toContainText('100', { timeout: 30_000 });
  await shot(page, 'detail');
});
