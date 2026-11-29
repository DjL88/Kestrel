import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { start, phone, photo, upload, maskPng, exportText, verdicts, lines } from './harness.mjs';

let h;
before(async () => { h = await start(); });
after(async () => { await h.stop(); });

async function open() {
  const p = await phone(h);
  await p.page.goto(h.origin + '/');
  await p.page.waitForSelector('html[data-ready="1"]');
  return p;
}
const cardsJson = (items) => upload('cards.json', Buffer.from(JSON.stringify({ format: 'inflight-swipe-cards/1', round: 1, items })), 'application/json');
async function pickPack(page, mode, files) {
  await page.check(`input[name=mode][value=${mode}]`);
  await page.setInputFiles('#pack-files', files);
}
async function expect(locator, re) { await locator.filter({ hasText: re }).waitFor({ timeout: 5000 }); }

test('crop cards: photo with a double dashed outline plus the cropped result; every swipe and button saves the one schema', async () => {
  const { page, context, errors } = await open();
  const imgs = []; const items = [];
  for (let i = 0; i < 6; i++) {
    imgs.push(upload(`p${i}.jpg`, await photo(page, i + 1, { w: 160, h: 100 })));
    items.push({ item_id: `p${i}`, image: `p${i}.jpg`, task: 'crop', candidate_id: 'c1', candidate: { kind: 'box', box: [0.1, 0.2, 0.5, 0.6], source: 'secret-model' } });
  }
  await page.locator('#reviewer').fill('Sam'); await page.locator('#reviewer').dispatchEvent('change');
  await pickPack(page, 'crop', [cardsJson(items), ...imgs]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stage canvas').count(), 2);
  assert.match(await page.locator('#stage').innerText(), /proposed crop outlined/); assert.match(await page.locator('#stage').innerText(), /crop on its own/);
  const sizes = await page.$$eval('#stage canvas', (cs) => cs.map((c) => [c.width, c.height]));
  assert.deepEqual(sizes[0], [160, 100]); assert.deepEqual(sizes[1], [80, 60]); // the crop is 0.5 x 0.6 of the photo
  // the outline is drawn in two tones, so it shows on dark and light: the box edge has both black and white pixels
  const tones = await page.evaluate(() => { const c = document.querySelector('#stage canvas'); const d = c.getContext('2d').getImageData(16, 20, 80, 3).data; let dark = 0; let light = 0; for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; if (l < 60) dark++; if (l > 700) light++; } return { dark, light }; });
  assert.ok(tones.dark > 0 && tones.light > 0, JSON.stringify(tones));
  const swipe = async (dx, dy) => {
    const box = await page.locator('.card').boundingBox(); const x = box.x + box.width / 2; const y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up();
  };
  await swipe(150, 0);                                              // good
  await swipe(-150, 5);                                             // bad
  await swipe(5, -150);                                             // too tight
  await page.getByRole('button', { name: /^Too loose/ }).click();
  await page.getByRole('button', { name: /^Cuts the subject/ }).click();
  await page.keyboard.press('u');
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.deepEqual(rows.map((r) => r.verdict), ['good', 'bad', 'too_tight', 'too_loose', 'cuts_subject', 'skip']);
  for (const r of rows) {
    assert.equal(r.task, 'crop'); assert.match(r.item_id, /^p\d$/); assert.match(r.photo_hash, /^[0-9a-f]{64}$/);
    assert.deepEqual(r.candidate.box, [0.1, 0.2, 0.5, 0.6]); assert.equal(r.candidate.source, 'secret-model'); assert.equal(r.candidate.candidate_id, 'c1');
    assert.equal(r.reviewer, 'Sam'); assert.equal(r.round, 1); assert.ok(r.session && r.app_version && r.ms >= 0);
    assert.ok(!JSON.stringify(r).includes('p0.jpg'), 'no file names');
  }
  assert.ok(!(await page.content()).includes('secret-model'), 'the producer label is never shown');
  assert.deepEqual(errors, []);
  await context.close();
});

test('mask cards: polygon and alpha PNG both draw an outline; the four verdicts and undo work; finished cards are skipped on a second pick', async () => {
  const { page, context, errors } = await open();
  const items = [
    { item_id: 'a', image: 'a.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'polygon', polygons: [[[0.2, 0.2], [0.8, 0.2], [0.5, 0.8]]] } },
    { item_id: 'b', image: 'b.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'alpha', file: 'b.m1.png' } },
    { item_id: 'c', image: 'c.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'alpha', file: 'c.m1.png' } },
    { item_id: 'd', image: 'd.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'alpha', file: 'missing.png' } }, // picture not picked: left out, said plainly
    { item_id: 'e', image: 'e.jpg', task: 'crop', candidate_id: 'c1', candidate: { kind: 'box', box: [0, 0, 1, 1] } },       // another task: not shown here
  ];
  const pics = [];
  for (const [i, n] of ['a', 'b', 'c', 'e'].entries()) pics.push(upload(`${n}.jpg`, await photo(page, i + 3, { w: 120, h: 80 })));
  pics.push(upload('b.m1.png', await maskPng(page), 'image/png'), upload('c.m1.png', await maskPng(page, { grey: true }), 'image/png'));
  await pickPack(page, 'mask', [cardsJson(items), ...pics]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stage canvas').count(), 1);
  const stats = async () => page.evaluate(() => { const c = document.querySelector('#stage canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let dark = 0; let light = 0; for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; if (l === 0) dark++; if (l === 765) light++; } return { dark, light }; });
  const first = await stats();
  assert.ok(first.dark > 20 && first.light > 20, 'polygon: double stroke (dark and light)');
  await page.getByRole('button', { name: /^Good/ }).click();
  await page.locator('#stage[data-card="2"]').waitFor();
  const second = await stats(); assert.ok(second.dark > 20 && second.light > 20, 'alpha PNG: double stroke');
  await page.keyboard.press('ArrowUp');                              // close
  await page.locator('#stage[data-card="3"]').waitFor();
  const third = await stats(); assert.ok(third.dark > 20 && third.light > 20, 'grey PNG: double stroke');
  await page.getByRole('button', { name: /^Undo/ }).click();
  await page.locator('#stage[data-card="4"]').waitFor();
  await page.getByRole('button', { name: /^Missed/ }).click();   // the undone card again, answered differently
  await page.locator('#stage[data-card="5"]').waitFor();
  await page.getByRole('button', { name: /^Good/ }).click();
  await page.locator('#done').waitFor({ state: 'visible' });
  await expect(page.locator('#done-text'), /1 card was left out because the picture was not picked/);
  const all = lines(await exportText(page));
  const undone = new Set(all.filter((r) => r.type === 'undo').map((r) => r.undoes));
  assert.equal(undone.size, 1, 'the undo is a new record, nothing was removed');
  const rows = all.filter((r) => r.type === 'verdict' && !undone.has(r.id));
  assert.deepEqual(rows.map((r) => [r.item_id, r.verdict]), [['a', 'good'], ['b', 'missed'], ['c', 'good']]);
  assert.deepEqual(rows.map((r) => r.candidate.kind), ['polygon', 'alpha', 'alpha']);
  assert.ok(rows.every((r) => r.task === 'mask'));
  // picking the same pack again skips what is done
  await page.locator('#done-back').click();
  await pickPack(page, 'mask', [cardsJson(items), ...pics]);
  await page.locator('#done').waitFor({ state: 'visible' });
  await expect(page.locator('#done-text'), /3 cards were skipped because you had already done them/);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a pack with no cards.json, or none for the chosen task, says so plainly', async () => {
  const { page, context } = await open();
  await pickPack(page, 'crop', [upload('x.jpg', await photo(page, 1))]);
  await expect(page.locator('#start-status'), /Pick the cards\.json file together with its pictures/);
  await pickPack(page, 'crop', [cardsJson([{ item_id: 'a', image: 'a.jpg', task: 'mask', candidate_id: 'm', candidate: { kind: 'polygon', polygons: [[[0, 0], [1, 0], [1, 1]]] } }]), upload('a.jpg', await photo(page, 2))]);
  await expect(page.locator('#start-status'), /no crop cards/);
  await context.close();
});

test('phone ergonomics for the new cards: 44 px targets, every swipe has a button, nothing leaves the page', async () => {
  const { page, context } = await open();
  const requests = []; page.on('request', (r) => requests.push(r.url()));
  await page.check('input[name=mode][value=mask]');
  const items = [{ item_id: 'a', image: 'a.jpg', task: 'mask', candidate_id: 'm1', candidate: { kind: 'polygon', polygons: [[[0.2, 0.2], [0.8, 0.2], [0.5, 0.8]]] } }];
  await pickPack(page, 'mask', [cardsJson(items), upload('a.jpg', await photo(page, 4))]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  for (const name of ['Good', 'Wrong thing', 'Close', 'Missed', 'Unsure, skip']) assert.equal(await page.getByRole('button', { name: new RegExp('^' + name) }).count(), 1, name);
  for (const b of await page.locator('#controls button').all()) { const box = await b.boundingBox(); assert.ok(box.height >= 44 && box.width >= 44); }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scrolling');
  assert.ok(requests.every((u) => u.startsWith(h.origin) || u.startsWith('blob:') || u.startsWith('data:')), requests.join(' '));
  await context.close();
});

test('cull cards: keep, reject, maybe with reasons; held-out and model fields are recorded; reasons reset each card', async () => {
  const { page, context, errors } = await open();
  const imgs = []; const items = [];
  for (let i = 0; i < 4; i++) {
    imgs.push(upload(`c${i}.jpg`, await photo(page, i + 1, { w: 160, h: 100 })));
    items.push({ item_id: `c${i}`, image: `c${i}.jpg`, task: 'cull', model_score: 0.7, uncertainty: 0.4 + i / 10, holdout: i === 0, round: 3, candidate: { kind: 'photo', source: 'cull-v1' } });
  }
  await page.locator('#reviewer').fill('Alex'); await page.locator('#reviewer').dispatchEvent('change');
  await pickPack(page, 'cull', [cardsJson(items), ...imgs]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stage canvas').count(), 1);
  assert.equal(await page.locator('#controls .reason').count(), 7);
  // reasons are words with a tick box, state exposed to assistive tech, not colour alone
  await page.getByRole('button', { name: /^.{0,3}Blurry/ }).click();
  await page.keyboard.press('7');
  assert.equal(await page.locator('#controls .reason[aria-pressed="true"]').count(), 2);
  assert.match(await page.locator('#controls .reason[aria-pressed="true"]').first().innerText(), /☑/);
  await page.getByRole('button', { name: /^Reject/ }).click();
  await page.locator('#stage[data-card="2"]').waitFor();
  assert.equal(await page.locator('#controls .reason[aria-pressed="true"]').count(), 0, 'reasons reset for the next card');
  await page.keyboard.press('ArrowRight');                            // keep
  await page.keyboard.press('ArrowUp');                               // maybe
  await page.keyboard.press('u');
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.equal(rows.length, 4);
  const byItem = Object.fromEntries(rows.map((r) => [r.item_id, r]));
  const first = rows[0];
  assert.deepEqual(rows.map((r) => r.verdict).sort(), ['keep', 'maybe', 'reject', 'skip']);
  const rejected = rows.find((r) => r.verdict === 'reject');
  assert.deepEqual([...rejected.tags].sort(), ['blurry', 'other']);
  assert.ok(rows.every((r) => r.task === 'cull' && r.reviewer === 'Alex' && r.model_score === 0.7 && typeof r.uncertainty === 'number' && r.round === 3));
  assert.equal(byItem.c0.holdout, true); assert.equal(byItem.c1.holdout, false);
  assert.equal(first.candidate.kind, 'photo');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the ten-minute option stops by itself, plainly', async () => {
  const { page, context } = await phone(h).then(async (p) => { await p.page.goto(h.origin + '/?tenMinutes=0.02'); await p.page.waitForSelector('html[data-ready="1"]'); return p; });
  const imgs = []; const items = [];
  for (let i = 0; i < 6; i++) { imgs.push(upload(`t${i}.jpg`, await photo(page, i + 1))); items.push({ item_id: `t${i}`, image: `t${i}.jpg`, task: 'cull' }); }
  await page.check('#ten-minutes');
  await pickPack(page, 'cull', [cardsJson(items), ...imgs]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^Keep/ }).click();
  await page.waitForTimeout(1500);                                   // 0.02 minutes is 1.2 seconds
  await page.keyboard.press('ArrowRight');
  await page.locator('#done').waitFor({ state: 'visible' });
  await expect(page.locator('#done-text'), /That was ten minutes, as you asked/);
  await context.close();
});

test('edit cards from one file: before above after, the four verdicts save steps and recipe; nothing else is picked', async () => {
  const { page, context, errors } = await open();
  const files = {}; const items = [];
  for (let i = 0; i < 4; i++) {
    files[`v${i}.before.jpg`] = `data:image/jpeg;base64,${(await photo(page, i + 1, { w: 120, h: 80 })).toString('base64')}`;
    files[`v${i}.after.jpg`] = `data:image/jpeg;base64,${(await photo(page, i + 7, { w: 120, h: 80 })).toString('base64')}`;
    items.push({ item_id: `v3-${i}`, image: `v${i}.after.jpg`, task: 'edit', candidate_id: `e${i}`,
      candidate: { kind: 'before_after', before: `v${i}.before.jpg`, steps: [{ key: 'didLift', value: 0.4 }], recipe: { exposure: 0.4 }, source: 'inflight-v3-auto' } });
  }
  const pack = upload('inflight-v3-judge.json', Buffer.from(JSON.stringify({ format: 'inflight-swipe-cards/1', items, files })), 'application/json');
  await pickPack(page, 'edit', [pack]);
  await page.locator('#stage canvas').first().waitFor({ state: 'visible' });
  assert.equal(await page.locator('#stage canvas').count(), 2);
  const text = await page.locator('#stage').innerText();
  assert.ok(text.indexOf('Before') >= 0 && text.indexOf('Before') < text.indexOf('After'), text);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('button', { name: /^Too strong/ }).click();
  await page.getByRole('button', { name: /^Too weak/ }).click();
  await page.locator('#done').waitFor({ state: 'visible' });
  const rows = verdicts(await exportText(page));
  assert.deepEqual(rows.map((r) => r.verdict), ['good', 'bad', 'too_strong', 'too_weak']);
  for (const r of rows) {
    assert.equal(r.task, 'edit'); assert.equal(r.candidate.kind, 'before_after'); assert.equal(r.candidate.source, 'inflight-v3-auto');
    assert.deepEqual(r.candidate.steps, [{ key: 'didLift', value: 0.4 }]); assert.deepEqual(r.candidate.recipe, { exposure: 0.4 });
  }
  assert.ok(!(await page.content()).includes('didLift'), 'steps are never shown');
  assert.deepEqual(errors, []);
  await context.close();
});
