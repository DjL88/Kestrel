import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gridGeometry, gridWindow, scrollToReveal, tilePosition } from './gridWindow';
import { chooseKeyAction, editKeyAction, moveSelection } from './keys';
import { clampCount, coarseProgress, fill, shutterText, signed } from './format';
import { filterCounts, isEditing, picksInOrder, searchPhotos, visiblePhotos } from './filters';
import { SLIDERS, sliderPatch, sliderValue } from './sliders';
import { fileStatuses } from './exportStatus';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EDIT, type PhotoEdit } from '../../core/photoEdits';
import { autoDevelop, type AutoDevelopInput } from '../../core/autoDevelop';
import { darkBackgroundBird, underexposedFlat, woodlandDarkBird } from '../../core/syntheticScenes';
import { source } from '../../i18n/areas/v3/source';
import { TEMPLATE_TOKENS } from '../../core/copyTemplate';

const none = { inField: false, onButton: false };

test('grid: three columns on a phone, more on a wide screen, and only nearby rows are rendered at 5,000 photos', () => {
  const phone = gridGeometry({ width: 343, count: 5000 });
  assert.equal(phone.columns, 3);
  assert.ok(phone.tileWidth >= 100 && phone.tileWidth * 3 + phone.gap * 2 <= 343);
  const desk = gridGeometry({ width: 1200, count: 5000 });
  assert.ok(desk.columns >= 6, `columns ${desk.columns}`);
  assert.equal(desk.rows, Math.ceil(5000 / desk.columns));
  assert.equal(desk.totalHeight, desk.rows * desk.rowHeight - desk.gap);

  const top = gridWindow(desk, 0, 800, 5000);
  assert.equal(top.firstRow, 0);
  assert.equal(top.startIndex, 0);
  const visibleRows = Math.ceil(800 / desk.rowHeight);
  assert.equal(top.endRow, visibleRows + 2, 'visible rows plus two below');
  assert.ok(top.endIndex - top.startIndex <= (visibleRows + 4) * desk.columns, 'never more than a screenful and a margin');

  const middle = gridWindow(desk, desk.rowHeight * 300.5, 800, 5000);
  assert.equal(middle.firstRow, 298, 'two rows above the first visible one');
  assert.equal(middle.startIndex, 298 * desk.columns);

  const end = gridWindow(desk, desk.totalHeight + 10_000, 800, 5000);
  assert.equal(end.endIndex, 5000, 'scrolling past the end still shows the last photos');
  assert.ok(end.startIndex < 5000);
});

test('grid: empty and odd sizes never throw or render negative ranges', () => {
  const empty = gridGeometry({ width: 0, count: 0 });
  assert.deepEqual(gridWindow(empty, 0, 0, 0), { firstRow: 0, endRow: 0, startIndex: 0, endIndex: 0 });
  const one = gridGeometry({ width: Number.NaN, count: 1 });
  const view = gridWindow(one, -50, Number.NaN, 1);
  assert.equal(view.startIndex, 0);
  assert.equal(view.endIndex, 1);
});

test('grid: tile positions and scrolling a selected tile into view', () => {
  const g = gridGeometry({ width: 1000, count: 100 });
  assert.deepEqual(tilePosition(g, 0), { top: 0, left: 0 });
  const second = tilePosition(g, g.columns + 1);
  assert.equal(second.top, g.rowHeight);
  assert.equal(second.left, g.tileWidth + g.gap);
  assert.equal(scrollToReveal(g, 0, 0, 600), null, 'already visible');
  const below = scrollToReveal(g, g.columns * 10, 0, 600);
  assert.ok(below !== null && below > 0);
  assert.equal(scrollToReveal(g, 0, 500, 600), 0, 'scrolls up to a tile above');
});

test('keys: P/X/U decide, 0-5 rate, arrows move, Space opens large, and fields keep their own keys', () => {
  assert.deepEqual(chooseKeyAction({ key: 'p' }, none), { type: 'decision', value: 'keep' });
  assert.deepEqual(chooseKeyAction({ key: 'P' }, none), { type: 'decision', value: 'keep' });
  assert.deepEqual(chooseKeyAction({ key: 'x' }, none), { type: 'decision', value: 'reject' });
  assert.deepEqual(chooseKeyAction({ key: 'u' }, none), { type: 'decision', value: null });
  assert.deepEqual(chooseKeyAction({ key: '4' }, none), { type: 'rating', value: 4 });
  assert.deepEqual(chooseKeyAction({ key: '0' }, none), { type: 'rating', value: 0 });
  assert.equal(chooseKeyAction({ key: '6' }, none), null);
  // AZERTY (French): the top row types '&', 'é', ... and needs Shift for digits. Both ways rate.
  assert.deepEqual(chooseKeyAction({ key: '1', code: 'Digit1', shiftKey: true }, none), { type: 'rating', value: 1 });
  assert.deepEqual(chooseKeyAction({ key: '&', code: 'Digit1' }, none), { type: 'rating', value: 1 });
  assert.deepEqual(chooseKeyAction({ key: 'à', code: 'Digit0' }, none), { type: 'rating', value: 0 });
  assert.deepEqual(chooseKeyAction({ key: '5', code: 'Numpad5' }, none), { type: 'rating', value: 5 });
  assert.equal(chooseKeyAction({ key: '§', code: 'Digit6' }, none), null);
  assert.deepEqual(chooseKeyAction({ key: 'ArrowDown' }, none), { type: 'move', dx: 0, dy: 1 });
  assert.deepEqual(chooseKeyAction({ key: ' ' }, none), { type: 'toggleLarge' });
  assert.deepEqual(chooseKeyAction({ key: 'Escape' }, none), { type: 'closeLarge' });
  assert.equal(chooseKeyAction({ key: ' ' }, { inField: false, onButton: true }), null, 'Space presses a focused button');
  assert.equal(chooseKeyAction({ key: 'ArrowLeft' }, { inField: true, onButton: false }), null, 'a slider keeps its arrows');
  assert.equal(chooseKeyAction({ key: 'p', ctrlKey: true }, none), null, 'browser shortcuts are left alone');
  assert.equal(chooseKeyAction({ key: 'z', metaKey: true }, none), null);
});

test('keys: moving the selection stays inside the list, by row and by page', () => {
  assert.equal(moveSelection(-1, { type: 'move', dx: 1, dy: 0 }, 5, 20, 3), 0, 'nothing selected starts at the first');
  assert.equal(moveSelection(-1, { type: 'last' }, 5, 20, 3), 19);
  assert.equal(moveSelection(0, { type: 'move', dx: -1, dy: 0 }, 5, 20, 3), 0);
  assert.equal(moveSelection(2, { type: 'move', dx: 0, dy: 1 }, 5, 20, 3), 7);
  assert.equal(moveSelection(17, { type: 'move', dx: 0, dy: 1 }, 5, 20, 3), 19, 'down from the last row stops at the end');
  assert.equal(moveSelection(2, { type: 'page', direction: 1 }, 5, 20, 3), 17);
  assert.equal(moveSelection(2, { type: 'page', direction: -1 }, 5, 20, 3), 0);
  assert.equal(moveSelection(4, { type: 'first' }, 5, 20, 3), 0);
  assert.equal(moveSelection(3, { type: 'move', dx: 1, dy: 0 }, 5, 0, 3), -1, 'an empty list selects nothing');
});

test('keys on Edit best: undo, redo, before, mask and moving between picks', () => {
  assert.deepEqual(editKeyAction({ key: 'z', ctrlKey: true }, none), { type: 'undo' });
  assert.deepEqual(editKeyAction({ key: 'Z', ctrlKey: true, shiftKey: true }, none), { type: 'redo' });
  assert.deepEqual(editKeyAction({ key: 'y', metaKey: true }, none), { type: 'redo' });
  assert.deepEqual(editKeyAction({ key: '\\' }, none), { type: 'beforeDown' });
  assert.deepEqual(editKeyAction({ key: 'm' }, none), { type: 'toggleMask' });
  assert.deepEqual(editKeyAction({ key: 'ArrowRight' }, none), { type: 'next' });
  assert.equal(editKeyAction({ key: 'ArrowRight' }, { inField: true, onButton: false }), null, 'a slider keeps its arrows');
});

test('format: placeholders are filled, numbers formatted, and a missing value never shows as code', () => {
  assert.equal(fill('Measuring {done} of {total}', { done: 340, total: 1200 }, (n) => n.toLocaleString('en-GB')), 'Measuring 340 of 1,200');
  assert.equal(fill('Hello {name}', {}), 'Hello ');
  assert.equal(signed(1.234), '+1.23');
  assert.equal(signed(-0.5), '−0.5');
  assert.equal(signed(0.001), '0');
  assert.equal(shutterText(1 / 2000), '1/2000');
  assert.equal(shutterText(2), '2');
  assert.equal(shutterText(undefined), null);
  assert.equal(clampCount(35, 20, 50), 35);
  assert.equal(clampCount(5, 20, 50), 20);
  assert.equal(clampCount(80, 20, 12), 12, 'never more than there are photos');
  assert.equal(clampCount(Number.NaN, 20, 50), 20);
});

test('format: the status line counts in tenths for big imports and exactly for small ones', () => {
  assert.equal(coarseProgress(341, 5000), 0);
  assert.equal(coarseProgress(1234, 5000), 1000);
  assert.equal(coarseProgress(5000, 5000), 5000);
  assert.equal(coarseProgress(7, 12), 7);
  assert.equal(coarseProgress(3, 0), 0);
});

type P = Parameters<typeof visiblePhotos>[0][number] & { measures: { score: number } | null; edit: { status: 'none' } };
const photo = (id: string, extra: Partial<P> = {}): P => ({
  id, tier: 'good', decision: null, picked: false, groupId: id, groupRank: 0, groupSize: 1, rating: 0, measures: null, edit: { status: 'none' }, ...extra,
});

test('filters: the selected photo stays its folded burst\'s visible tile while the ranking settles', () => {
  // Three frames of one burst; the ranking settles after "All measured" and the best frame moves from p1 to p2.
  const before = [
    photo('p1', { groupId: 'g', groupSize: 3, groupRank: 0 }),
    photo('p2', { groupId: 'g', groupSize: 3, groupRank: 1 }),
    photo('p3', { groupId: 'g', groupSize: 3, groupRank: 2 }),
  ];
  const after = [
    photo('p1', { groupId: 'g', groupSize: 3, groupRank: 1 }),
    photo('p2', { groupId: 'g', groupSize: 3, groupRank: 0 }),
    photo('p3', { groupId: 'g', groupSize: 3, groupRank: 2 }),
  ];
  assert.deepEqual(visiblePhotos(before, 'all', true, null, 'p1').map((p) => p.id), ['p1']);
  assert.deepEqual(visiblePhotos(after, 'all', true, null).map((p) => p.id), ['p2'], 'nothing selected: the best frame is the cover');
  assert.deepEqual(visiblePhotos(after, 'all', true, null, 'p1').map((p) => p.id), ['p1'], 'the selected frame is never folded away');
  assert.deepEqual(visiblePhotos(after, 'all', true, null, 'p3').map((p) => p.id), ['p3'], 'whatever its rank');
  // Only within its own burst, only when it is shown by the filter, and an opened burst shows every frame anyway.
  const two = [...after, photo('q', { groupId: 'h', groupSize: 2, groupRank: 0 }), photo('r', { groupId: 'h', groupSize: 2, groupRank: 1 })];
  assert.deepEqual(visiblePhotos(two, 'all', true, null, 'p3').map((p) => p.id), ['p3', 'q']);
  assert.deepEqual(visiblePhotos(after, 'best', true, null, 'p3').map((p) => p.id), visiblePhotos(after, 'best', true, null).map((p) => p.id));
  assert.deepEqual(visiblePhotos(after, 'all', true, 'g', 'p3').map((p) => p.id), ['p1', 'p2', 'p3']);
  assert.deepEqual(visiblePhotos(after, 'all', true, null, 'nobody').map((p) => p.id), ['p2']);
});

test('filters: tiers and decisions filter, bursts show their best frame until opened', () => {
  const photos = [
    photo('a', { tier: 'best', groupId: 'a', groupSize: 3, groupRank: 0 }),
    photo('b', { tier: 'good', groupId: 'a', groupSize: 3, groupRank: 1, decision: 'keep' }),
    photo('c', { tier: 'review', groupId: 'a', groupSize: 3, groupRank: 2 }),
    photo('d', { tier: 'review', decision: 'reject' }),
    photo('e', { tier: 'best', picked: true }),
  ];
  assert.deepEqual(visiblePhotos(photos, 'all', false, null).map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(visiblePhotos(photos, 'all', true, null).map((p) => p.id), ['a', 'd', 'e']);
  assert.deepEqual(visiblePhotos(photos, 'all', true, 'a').map((p) => p.id), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(visiblePhotos(photos, 'review', true, null).map((p) => p.id), ['c', 'd'], 'the best remaining frame of a burst stands in');
  assert.deepEqual(visiblePhotos(photos, 'kept', true, null).map((p) => p.id), ['b']);
  assert.deepEqual(visiblePhotos(photos, 'setAside', false, null).map((p) => p.id), ['d']);
  assert.deepEqual(visiblePhotos(photos, 'picks', false, null).map((p) => p.id), ['e']);
  const counts = filterCounts(photos);
  assert.equal(counts.all, 5);
  assert.equal(counts.best, 2);
  assert.equal(counts.review, 2);
});

test('filters: picks are listed best first, then in shoot order', () => {
  const photos = [
    photo('a', { picked: true, measures: { score: 60 } }),
    photo('b', { picked: false, measures: { score: 99 } }),
    photo('c', { picked: true, measures: { score: 80 } }),
    photo('d', { picked: true, measures: { score: 60 } }),
  ];
  assert.deepEqual(picksInOrder(photos as unknown as (P & { picked: boolean; measures: never })[]).map((p) => p.id), ['c', 'a', 'd']);
});

/** KNOB_LIMITS read from enhanceRecipe.ts as text: importing it would reach a file that names a model (noModels.test). */
function knobLimits(): Record<string, [number, number]> {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'core', 'enhanceRecipe.ts'), 'utf8');
  const block = /export const KNOB_LIMITS[^=]*=\s*\{([\s\S]*?)\};/.exec(text)?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/(\w+):\s*\[(-?[\d.]+),\s*(-?[\d.]+)\]/g)].map((m) => [m[1], [Number(m[2]), Number(m[3])]]));
}

test('sliders: ranges come from the editor limits, values are clamped and rounded', () => {
  const KNOB_LIMITS = knobLimits();
  assert.ok(KNOB_LIMITS.exposure && KNOB_LIMITS.warmth, 'KNOB_LIMITS found in enhanceRecipe.ts');
  const exposure = SLIDERS.find((spec) => spec.field === 'exposure')!;
  // Wider than KNOB_LIMITS.exposure: Auto's guided dark lift reaches 5 units (2 EV), and the renderer accepts it.
  assert.deepEqual([exposure.min, exposure.max], [-5, 5]);
  assert.ok(exposure.min <= KNOB_LIMITS.exposure[0] && exposure.max >= KNOB_LIMITS.exposure[1]);
  const warmth = SLIDERS.find((spec) => spec.field === 'warmth')!;
  assert.deepEqual([warmth.min, warmth.max], [...KNOB_LIMITS.warmth]);
  assert.deepEqual(SLIDERS.map((spec) => spec.field), ['exposure', 'contrast', 'shadows', 'highlights', 'whites', 'blacks', 'warmth', 'tint', 'vibrance', 'denoiseOwn']);
  // Every tone and colour value Auto's finishing edit writes (autoFinish.ts) can be reached by hand.
  for (const field of ['contrast', 'whites', 'blacks', 'tint'] as const) assert.ok(SLIDERS.some((spec) => spec.field === field), field);
  assert.deepEqual(sliderPatch(exposure, 9), { exposure: 5 });
  assert.deepEqual(sliderPatch(exposure, 0.333), { exposure: 0.35 });
  const noise = SLIDERS.find((spec) => spec.field === 'denoiseOwn')!;
  assert.deepEqual(sliderPatch(noise, -1), { denoiseOwn: 0 });
  assert.equal(sliderValue(DEFAULT_EDIT, 'shadows'), 0, 'an absent field reads as 0');
  assert.equal(sliderValue({ ...DEFAULT_EDIT, exposure: 1.2 }, 'exposure'), 1.2);
  assert.equal(sliderValue(null, 'exposure'), 0);
  for (const spec of SLIDERS) assert.ok(spec.label in source, `${spec.label} has words`);
});

test('export: each file shows waiting, exporting, saved or failed from the engine progress', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const names = new Map([['a', 'A.NEF'], ['b', 'B.NEF'], ['c', 'C.NEF'], ['d', 'D.NEF']]);
  const start = fileStatuses(ids, { done: 0, total: 4, current: 'A.NEF', failed: [] }, true, names);
  assert.deepEqual([...start.values()], ['working', 'waiting', 'waiting', 'waiting']);
  const mid = fileStatuses(ids, { done: 2, total: 4, current: 'C.NEF', failed: [{ id: 'b', message: 'msgExportFailed' }] }, true, names);
  assert.deepEqual([...mid.values()], ['saved', 'failed', 'working', 'waiting']);
  const end = fileStatuses(ids, { done: 4, total: 4, current: null, failed: [{ id: 'd', message: 'x' }] }, false, names);
  assert.deepEqual([...end.values()], ['saved', 'saved', 'saved', 'failed']);
});

test('words: every reason, step and message key the engine and core send has V3 words', () => {
  const keys = [
    'reasonSharpSubject', 'reasonSharpSomewhere', 'reasonFrameDark', 'reasonFrameBright', 'reasonSoft', 'reasonTooPlain', 'reasonFocusMissed', 'reasonFocusHit', 'reasonWellExposed', 'reasonDark', 'reasonBright',
    'reasonClipped', 'reasonNoisy', 'reasonStandsOut', 'reasonWouldClip', 'reasonWouldLoseDetail', 'reasonColourShift', 'reasonNoSafeEdit',
    'didLift', 'didDarken', 'didShadows', 'didHighlights', 'didContrast', 'didWarmth', 'didTint', 'didBlacks', 'didVibrance', 'didSubjectLift', 'didSubjectDetail',
    'didDenoise', 'didBackgroundDenoise', 'didGuardHighlights', 'didNothing',
    'msgEditingPreviewNotRaw', 'msgDevelopedPortable', 'msgRawDevelopFailed', 'msgExportFailed',
    'problemCouldNotRead', 'problemUnsupportedFormat', 'problemHeicNotSupported', 'problemCouldNotDecode', 'problemNoPreview', 'problemMeasureTimedOut',
    'msgDevelopTimedOut', 'msgEditFailed', 'msgEditTimedOut', 'msgEditNotSupported', 'msgCouldNotDecode', 'msgCouldNotEncode',
    'msgExportRawFailed', 'msgExportNeedsRawDecoder', 'msgExportEditNotSupported', 'msgExportTimedOut', 'msgExportCancelled', 'msgPhotoNotFound',
    'msgDeveloping', 'msgEditing', 'msgLeftAsShot',
  ];
  for (const key of keys) assert.equal(typeof (source as Record<string, unknown>)[key], 'string', key);
  for (const [key, text] of Object.entries(source)) {
    const placeholders = [...text.matchAll(/\{([^}]*)\}/g)].map((match) => match[1]);
    if (key === 'copyTemplateHint') {
      assert.deepEqual(placeholders, TEMPLATE_TOKENS);
      continue;
    }
    for (const name of placeholders) assert.match(name, /^[a-z]+$/, `${key}: placeholder {${name}}`);
  }
});

test('sliders: every value Auto writes lies inside its Fine-tune slider, so a nudge never halves the edit', () => {
  const scenes = [darkBackgroundBird(18), darkBackgroundBird(25), darkBackgroundBird(35), darkBackgroundBird(50), underexposedFlat(), woodlandDarkBird()];
  const subjectOf = (scene: ReturnType<typeof darkBackgroundBird>): NonNullable<AutoDevelopInput['subject']> => ({
    grid: scene.grid, weights: Float32Array.from(scene.subject), box: { x: 0.3, y: 0.3, w: 0.4, h: 0.4 },
    confidence: 'high', method: 'focus-and-separation', coverage: scene.subject.reduce((a, b) => a + b, 0) / scene.subject.length,
  });
  let biggestLift = 0;
  for (const scene of scenes) {
    for (const iso of [400, 3200, 6400]) {
      for (const subject of [subjectOf(scene), null]) {
        const { recipe } = autoDevelop({ rgba: scene.pixels, width: scene.width, height: scene.height, iso, subject });
        biggestLift = Math.max(biggestLift, recipe.exposure);
        for (const spec of SLIDERS) {
          const value = sliderValue(recipe as PhotoEdit, spec.field);
          assert.ok(value >= spec.min && value <= spec.max, `${scene.name} ISO ${iso}: ${spec.field} ${value} outside ${spec.min}..${spec.max}`);
        }
      }
    }
  }
  assert.ok(biggestLift > 2.5, `a decisive lift past the old 2.5 limit is covered (largest ${biggestLift})`);
});

test('filters: only queued, developing and editing picks count as work in progress', () => {
  assert.deepEqual(['none', 'queued', 'developing', 'editing', 'ready', 'left-as-shot', 'failed'].map((status) => isEditing(status as never)),
    [false, true, true, true, false, false, false]);
});

test('search finds keywords, keyword: takes a parent, and in:"…" shows one collection', () => {
  const photos = [
    { id: 'k', name: 'a.jpg', keywords: ['Birds > Kingfisher'], collections: ['Trip 2026'] },
    { id: 'h', name: 'b.jpg', keywords: ['Birds > Heron'] },
    { id: 'c', name: 'c.jpg' },
  ];
  assert.deepEqual([...searchPhotos(photos, 'kingfisher')!.ids], ['k']);
  assert.deepEqual([...searchPhotos(photos, 'keyword:Birds')!.ids], ['k', 'h']);
  assert.deepEqual([...searchPhotos(photos, 'in:"Trip 2026"')!.ids], ['k']);
  assert.deepEqual([...searchPhotos(photos, 'keyword:Birds heron')!.ids], ['h']);
});
