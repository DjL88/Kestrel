import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, phone, photo, upload, choose, exportText, lines, verdicts } from './harness.mjs';

let h;
before(async () => { h = await start(); });
after(async () => { await h.stop(); });

async function open(extra, query = '') {
  const p = await phone(h, extra);
  await p.page.goto(h.origin + '/' + query);
  await p.page.waitForSelector('html[data-ready="1"]');
  return p;
}
async function files(page, n, opts = {}) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(upload(`IMG_SECRET_${1000 + i}.jpg`, await photo(page, i + 1, typeof opts === 'function' ? opts(i) : opts)));
  return out;
}
const waitCard = (page) => page.locator('#stage canvas').first().waitFor({ state: 'visible' });
const progress = (page) => page.locator('#progress');

test('pick mode: tap a version, instant advance, answers saved with exact variant parameters', async () => {
  const { page, context, errors } = await open();
  await choose(page, await files(page, 3), 'pick');
  await waitCard(page);
  assert.equal(await page.locator('#stage .choice').count(), 4);
  await page.locator('#stage .choice').nth(2).click();
  await expect(progress(page), /1 done/);
  await page.keyboard.press('2');
  await page.getByRole('button', { name: 'None look right' }).click();
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.verdict), ['pick', 'pick', 'none']);
  for (const r of rows) {
    assert.equal(r.mode, 'pick'); assert.equal(r.variants.length, 4);
    assert.ok(r.variants.some((v) => v.key === 'orig'));
    assert.match(r.hash, /^[0-9a-f]{64}$/); assert.match(r.srcHash, /^[0-9a-f]{64}$/);
    assert.deepEqual([r.width, r.height, r.thumbWidth, r.thumbHeight], [120, 80, 120, 80]);
    assert.ok(r.variants.every((v) => v.params.exposure >= -0.8 && v.params.exposure <= 0.8));
    assert.equal(r.picked === null, r.verdict !== 'pick');
    if (r.picked) assert.ok(r.variants.some((v) => v.key === r.picked));
    assert.ok(r.ms >= 0 && r.sessionId && r.appVersion);
  }
  assert.deepEqual([...new Set(rows.map((r) => new Set(r.variants.map((v) => v.pos)).size))], [4]);
  assert.deepEqual(errors, []);
  await context.close();
});

test('judge mode: every swipe direction, every button, keys, and undo', async () => {
  const { page, context } = await open();
  await choose(page, await files(page, 8), 'judge');
  await waitCard(page);
  const swipe = async (dx, dy) => {
    const box = await page.locator('.card canvas').boundingBox();
    const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up();
  };
  await swipe(150, 0);    // good
  await swipe(-150, 10);  // bad
  await swipe(5, -150);   // too bright
  await swipe(5, 150);    // too dark
  await page.keyboard.press('w'); // too warm
  await page.getByRole('button', { name: /^Magenta cast/ }).click();
  await page.getByRole('button', { name: /^All fine/ }).click();
  await page.keyboard.press('u'); // skip
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.deepEqual(rows.map((r) => r.verdict + (r.tags.length ? ':' + r.tags : '')), ['good', 'bad', 'too_bright', 'too_dark', 'too_warm', 'cast:magenta', 'all_fine', 'skip']);
  for (const r of rows) assert.equal(r.variants.length, 1);
  await context.close();
});

test('a short drag does nothing, and undo steps back one card and cancels the answer', async () => {
  const { page, context } = await open();
  await choose(page, await files(page, 4), 'judge');
  await waitCard(page);
  const box = await page.locator('.card canvas').boundingBox();
  await page.mouse.move(box.x + 40, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 70, box.y + 45, { steps: 3 }); await page.mouse.up();
  await expect(progress(page), /^0 done/);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
  await expect(progress(page), /^2 done/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(progress(page), /^1 done/);
  await page.keyboard.press('z');
  await expect(progress(page), /^0 done/);
  await page.keyboard.press('ArrowUp');
  await page.getByRole('button', { name: 'Stop for now' }).click();
  const all = lines(await exportText(page));
  assert.equal(all.filter((r) => r.type === 'undo').length, 2, 'undo is appended, never an erase');
  assert.deepEqual(verdicts(JSON.stringify(all[0]) + '\n' + all.slice(1).map((r) => JSON.stringify(r)).join('\n')).length, 3);
  await expect(page.locator('#saved'), /1 answer saved/);
  await context.close();
});

test('A/B mode: arrow keys pick a side, both fine, neither', async () => {
  const { page, context } = await open();
  await choose(page, await files(page, 4), 'ab');
  await waitCard(page);
  assert.equal(await page.locator('#stage .choice').count(), 2);
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: /^Both fine/ }).click();
  await page.keyboard.press('n');
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.deepEqual(rows.map((r) => r.verdict), ['pick', 'pick', 'both_fine', 'neither']);
  assert.ok(rows.every((r) => r.variants.length === 2 && new Set(r.variants.map((v) => v.key)).size === 2));
  assert.ok(rows[0].picked === rows[0].variants[0].key && rows[1].picked === rows[1].variants[1].key);
  await context.close();
});

test('a file that cannot be decoded is passed over with a plain note', async () => {
  const { page, context } = await open();
  const good = await files(page, 2);
  await choose(page, [good[0], upload('IMG_BROKEN.heic', Buffer.from('not an image at all'), 'image/heic'), good[1]], 'judge');
  await waitCard(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#notice'), /Can't open this one here/);
  await waitCard(page);
  await page.keyboard.press('ArrowRight');
  await page.locator('#done').waitFor({ state: 'visible' });
  await expect(page.locator('#done-text'), /1 photo could not be opened here/);
  assert.equal(verdicts(await exportText(page)).length, 2);
  await context.close();
});

test('EXIF orientation is applied and the capture date is kept; file names and GPS never are', async () => {
  const { page, context } = await open();
  const f = [upload('IMG_SECRET_ROT.jpg', await photo(page, 3, { w: 120, h: 80, orientation: 6, date: '2026:03:01 12:34:56' }))];
  await choose(page, f, 'judge');
  await waitCard(page);
  const dims = await page.locator('.card canvas').evaluate((c) => [c.width, c.height]);
  assert.deepEqual(dims, [80, 120], 'turned upright');
  await page.keyboard.press('f');
  const text = await exportText(page);
  const [r] = verdicts(text);
  assert.deepEqual([r.width, r.height, r.captured], [80, 120, '2026-03-01T12:34:56']);
  assert.ok(!/SECRET|IMG_|\.jpg|gps|latitude/i.test(text), 'no file name or GPS in the export');
  await context.close();
});

test('large photos are shrunk to 1,024 px on the long edge, and the thumbnail is 256 px', async () => {
  const { page, context } = await open();
  await choose(page, [upload('big.jpg', await photo(page, 2, { w: 2400, h: 1600 }))], 'judge');
  await waitCard(page);
  assert.deepEqual(await page.locator('.card canvas').evaluate((c) => [c.width, c.height]), [1024, 683]);
  await page.keyboard.press('f');
  const [r] = verdicts(await exportText(page));
  assert.deepEqual([r.width, r.height, r.thumbWidth, r.thumbHeight], [2400, 1600, 256, 171]);
  await context.close();
});

test('about 5 percent come back later, silently, linked to the first answer', async () => {
  const { page, context } = await open();
  await choose(page, await files(page, 20, (i) => ({ w: 60, h: 40 })), 'judge');
  for (let i = 1; i <= 21; i++) {
    await page.waitForFunction((n) => document.getElementById('stage').dataset.card === String(n), i);
    await page.keyboard.press('ArrowRight');
  }
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.equal(rows.length, 21);
  const again = rows.filter((r) => r.reshowOf);
  assert.equal(again.length, 1);
  const first = rows.find((r) => r.id === again[0].reshowOf);
  assert.equal(first.itemId, again[0].itemId);
  assert.equal(first.variants[0].key, again[0].variants[0].key, 'the same version is shown again');
  assert.equal(await page.locator('#stage').getAttribute('aria-label'), null);
  await context.close();
});

test('answers survive closing the page; choosing the same photos again skips the finished ones', async () => {
  const { page, context } = await open();
  const set = await files(page, 4);
  await choose(page, set, 'judge');
  await waitCard(page);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: 'Stop for now' }).click();
  await page.reload(); await page.waitForSelector('html[data-ready="1"]');
  await expect(page.locator('#saved'), /2 answers saved on this phone/);
  await choose(page, set, 'judge');
  await waitCard(page);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  await page.locator('#done').waitFor({ state: 'visible' });
  await expect(page.locator('#done-text'), /2 photos were skipped because you had already done them/);
  assert.equal(verdicts(await exportText(page)).length, 4);
  // A different mode treats them as new.
  await page.click('#done-back');
  await choose(page, set.slice(0, 1), 'pick');
  await waitCard(page);
  assert.equal(await page.locator('#stage .choice').count(), 4);
  await context.close();
});

test('export opens the share sheet when there is one; import loads an earlier export on another device', async () => {
  const a = await open();
  await a.page.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = () => true;
    navigator.share = async (data) => { window.__shared = await Promise.all(data.files.map(async (f) => ({ name: f.name, type: f.type, text: await f.text() }))); };
  });
  await a.page.reload(); await a.page.waitForSelector('html[data-ready="1"]');
  await choose(a.page, await files(a.page, 3), 'judge');
  for (let i = 1; i <= 3; i++) {
    await a.page.waitForFunction((n) => document.getElementById('stage').dataset.card === String(n), i);
    await a.page.keyboard.press('ArrowRight');
  }
  await a.page.locator('#done-export').click();
  await a.page.waitForFunction(() => window.__shared);
  const shared = await a.page.evaluate(() => window.__shared);
  assert.equal(shared.length, 2);
  assert.match(shared[0].name, /^inflight-swipe-\d{8}-\d{6}\.jsonl$/);
  assert.equal(JSON.parse(shared[1].text).verdicts, 3);
  await expect(a.page.locator('#done-text'), /3 answers shared as/);

  const b = await open();
  await b.page.locator('#import-file').setInputFiles({ name: 'earlier.jsonl', mimeType: 'text/plain', buffer: Buffer.from(shared[0].text) });
  await expect(b.page.locator('#exchange-status'), /Added 3 records; 0 already here/);
  await expect(b.page.locator('#saved'), /3 answers saved/);
  await b.page.locator('#import-file').setInputFiles({ name: 'earlier.jsonl', mimeType: 'text/plain', buffer: Buffer.from(shared[0].text) });
  await expect(b.page.locator('#exchange-status'), /Added 0 records; 3 already here/);
  await b.page.locator('#import-file').setInputFiles({ name: 'x.jsonl', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(b.page.locator('#exchange-status'), /doesn't look like an InFlight Swipe export/);
  await a.context.close(); await b.context.close();
});

test('a gentle break note appears after the set time and does not block anything', async () => {
  const { page, context } = await open({}, '?breakMinutes=0.03');
  await choose(page, await files(page, 4), 'judge');
  await waitCard(page);
  await page.waitForTimeout(2200);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#break'), /short break might be nice/);
  await page.keyboard.press('ArrowRight'); // still works with the note showing
  await expect(progress(page), /^2 done/);
  await page.getByRole('button', { name: 'Carry on' }).click();
  assert.equal(await page.locator('#break').isHidden(), true);
  await context.close();
});

test('nothing leaves the page: every request is to the app itself, and the app opens offline after one visit', async () => {
  const { page, context } = await open();
  const seen = [];
  page.on('request', (r) => seen.push(r.url()));
  await choose(page, await files(page, 3), 'pick');
  await waitCard(page); await page.keyboard.press('1');
  await page.getByRole('button', { name: 'Stop for now' }).click();
  await exportText(page);
  assert.ok(seen.every((u) => u.startsWith(h.origin) || u.startsWith('blob:') || u.startsWith('data:')), seen.join('\n'));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // now controlled by the service worker
  await page.waitForSelector('html[data-ready="1"]');
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker in control');
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('html[data-ready="1"]');
  await expect(page.locator('#saved'), /1 answer saved on this phone/);
  await choose(page, await files(page, 1), 'judge');
  await waitCard(page);
  await context.close();
});

test('calm and accessible: 44 px targets, visible focus, labelled swipes, reduced motion, no colour-only cues', async () => {
  const { page, context } = await open({ reducedMotion: 'reduce' });
  for (const mode of ['judge', 'pick', 'ab']) {
    await page.goto(h.origin + '/'); await page.waitForSelector('html[data-ready="1"]');
    await choose(page, await files(page, 2), mode);
    await waitCard(page);
    const small = await page.$$eval('#play button, #play input', (els) => els.filter((e) => e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [e.textContent.trim().slice(0, 20), Math.round(r.width), Math.round(r.height)]; }).filter(([, w, hh]) => w < 44 || hh < 44));
    assert.deepEqual(small, [], `${mode}: targets under 44 px`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${mode}: no sideways scroll`);
    const names = await page.$$eval('#play button', (els) => els.map((e) => e.getAttribute('aria-label') || e.textContent.trim()));
    assert.ok(names.every(Boolean));
  }
  await page.goto(h.origin + '/'); await page.waitForSelector('html[data-ready="1"]');
  await choose(page, await files(page, 2), 'judge');
  await waitCard(page);
  // Swipe feedback is words, and the card does not slide under reduced motion.
  const box = await page.locator('.card canvas').boundingBox();
  await page.mouse.move(box.x + 50, box.y + 50); await page.mouse.down(); await page.mouse.move(box.x + 140, box.y + 52, { steps: 5 });
  await expect(page.locator('.hint'), /Good/);
  assert.equal(await page.locator('.card').evaluate((e) => e.style.transform), '');
  await page.mouse.move(box.x + 10, box.y + 50, { steps: 5 }); await page.mouse.up();
  await expect(progress(page), /^0 done/); // moved back under the limit: nothing happened
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => { const e = document.activeElement; return e ? getComputedStyle(e).outlineStyle + ' ' + getComputedStyle(e).outlineWidth : ''; });
  assert.match(outline, /solid 3px/);
  const text = await page.locator('body').innerText();
  assert.ok(!/streak|score|points|level up/i.test(text));
  await context.close();
});

// Poll for text instead of failing at once.
async function expect(locator, re) {
  const deadline = Date.now() + 8000; let text = '';
  while (Date.now() < deadline) { text = (await locator.textContent()) || ''; if (re.test(text)) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.match(text, re);
}
