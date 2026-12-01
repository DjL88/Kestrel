import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PhotoEdit } from './photoEdits';
import {
  BUILT_IN_STYLES, PACK_MIN_PEOPLE, STYLE_KEYS, applyStyle, autoBaseline, cleanCurve, cleanDelta, deltaFromEdit, exportMyStyles,
  genresForPhoto, importMyStyles, orderStyles, parseMyStyles, parseStylesPack, previewRecipe, removeMyStyle, renameMyStyle,
  saveMyStyle, serialiseMyStyles, styledPatch, type Style,
} from './styles';

const edit = (v: Partial<PhotoEdit>): PhotoEdit => ({ exposure: 0, warmth: 0, colour: 0, ...v });
const warm: Style = { id: 'mine:warm', name: 'Warm low-key', source: 'mine', genres: ['landscape'], delta: { warmth: 0.2, exposure: -0.5, contrast: 0.3 } };

test('a delta keeps known style sliders only, clamped to the style limits, and never masks, crop, heal or sharpening', () => {
  const d = cleanDelta({ exposure: 9, warmth: -3, contrast: 0.5, sharpen: 1, masks: [], framing: {}, nope: 1, shadows: Number.NaN, tint: 0 });
  assert.deepEqual(d, { exposure: 1, warmth: -0.5, contrast: 0.5 });
  for (const key of Object.keys(d)) assert.ok((STYLE_KEYS as readonly string[]).includes(key));
});

test('applying adds the delta to the current recipe (Auto first, then the style), one patch, clamped to the renderer', () => {
  const recipe = edit({ exposure: 4.8, warmth: 0.9, contrast: 0.2, masks: [] });
  const { patch, applied } = applyStyle(recipe, warm, 1, null);
  assert.deepEqual(patch, { warmth: 1, exposure: 4.3, contrast: 0.5 });
  assert.equal('masks' in patch, false, 'masks are never in the patch');
  assert.deepEqual(applied.base.values, { warmth: 0.9, exposure: 4.8, contrast: 0.2 });
});

test('strength recomputes from the remembered base (never compounds), and 0 gives the base back', () => {
  const recipe = edit({ contrast: 0.2 });
  const first = applyStyle(recipe, warm, 1, null);
  const after = { ...recipe, ...first.patch } as PhotoEdit;
  const half = applyStyle(after, warm, 0.5, first.applied);
  assert.deepEqual(half.patch, { warmth: 0.1, exposure: -0.25, contrast: 0.35 });
  const afterHalf = { ...after, ...half.patch } as PhotoEdit;
  const off = applyStyle(afterHalf, warm, 0, half.applied);
  assert.deepEqual(off.patch, { warmth: 0, exposure: 0, contrast: 0.2 });
});

test('a hand change after the style makes the current values the new base', () => {
  const first = applyStyle(edit({}), warm, 1, null);
  const handEdited = edit({ ...first.patch, contrast: 1 });
  const again = applyStyle(handEdited, warm, 1, first.applied);
  assert.equal(again.applied.base.values.contrast, 1);
  assert.equal(again.patch.contrast, 1.3);
});

test('a style curve blends in only while the photo curve is straight; a drawn curve is never replaced', () => {
  const curved: Style = { ...warm, id: 'c', curve: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]] };
  const straight = applyStyle(edit({}), curved, 0.5, null).patch;
  assert.deepEqual(straight.curve, [[0, 0], [0.25, 0.225], [0.75, 0.785], [1, 1]]);
  const drawn = applyStyle(edit({ curve: [[0, 0.1], [1, 1]] }), curved, 1, null).patch;
  assert.equal(drawn.curve, undefined);
  assert.equal(cleanCurve([[0, 0], [0.5, 0.9], [1, 1]])?.[1][1], 0.65, 'a curve never moves more than 0.15 off the line');
  assert.equal(cleanCurve([[0.5, 0.5], [0.2, 0.2]]), undefined, 'x must increase');
});

test('saving a style measures the hand changes over Auto at its strength, so it travels to other photos', () => {
  const auto = edit({ exposure: 2, shadows: 0.4, contrast: 0.2 });
  const final = edit({ exposure: 1.5, shadows: 0.4, contrast: 0.6, warmth: 0.1, masks: [] });
  assert.deepEqual(deltaFromEdit(final, autoBaseline(auto, 1)), { exposure: -0.5, warmth: 0.1, contrast: 0.4 });
  assert.equal(deltaFromEdit(auto, autoBaseline(auto, 1)), null, 'nothing beyond Auto is not a style');
  assert.deepEqual(deltaFromEdit(edit({ shadows: 0.4 }), autoBaseline(auto, 0.5)), { exposure: -1, shadows: 0.2, contrast: -0.1 });
});

test('my styles: save, same name replaces, rename refuses duplicates, delete, limits, corrupt storage', () => {
  let list = saveMyStyle([], 'Bright and clean', { exposure: 0.3 }, ['landscape'], 'a')!;
  list = saveMyStyle(list, 'bright AND clean', { exposure: 0.4 }, [], 'b')!;
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'a');
  assert.equal(list[0].delta.exposure, 0.4);
  assert.equal(saveMyStyle(list, '  ', { exposure: 1 }, [], 'c'), null);
  assert.equal(saveMyStyle(list, 'Nothing', { sharpen: 1 }, [], 'c'), null);
  list = saveMyStyle(list, 'Moody', { contrast: 0.5 }, [], 'c')!;
  assert.equal(renameMyStyle(list, 'c', 'Bright and clean'), null);
  list = renameMyStyle(list, 'c', 'Moody blue')!;
  assert.equal(list[1].name, 'Moody blue');
  assert.deepEqual(parseMyStyles(serialiseMyStyles(list)), list);
  assert.deepEqual(removeMyStyle(list, 'a').map((s) => s.id), ['c']);
  assert.deepEqual(parseMyStyles('{oops'), []);
  assert.deepEqual(parseMyStyles(JSON.stringify([{ id: 'x', name: 'X', delta: { masks: 1 } }, { id: '../', name: 'Y', delta: { exposure: 1 } }])), []);
});

test('import and export: a small file of names and numbers; bad, foreign or newer files change nothing', () => {
  const list = saveMyStyle([], 'Warm low-key', { warmth: 0.2, contrast: 0.3 }, ['landscape'], 'a')!;
  const text = exportMyStyles(list);
  assert.ok(!text.includes('"id"'), 'ids stay on the device');
  let n = 0;
  const into = importMyStyles(saveMyStyle([], 'Other', { tint: 0.1 }, [], 'o')!, text, () => `n${n++}`);
  assert.deepEqual([into.added, into.replaced, into.skipped], [1, 0, 0]);
  assert.equal(into.styles[1].delta.warmth, 0.2);
  assert.deepEqual(importMyStyles(list, text, () => 'z').replaced, 1);
  assert.equal(importMyStyles(list, 'nope', () => 'z').error, 'unreadable');
  assert.equal(importMyStyles(list, '{"format":"kestrel-looks","looks":[]}', () => 'z').error, 'not-styles');
  assert.equal(importMyStyles(list, '{"format":"kestrel-styles","version":9,"styles":[]}', () => 'z').error, 'newer');
  const hostile = JSON.stringify({ format: 'kestrel-styles', version: 1, styles: [{ name: 'Big', delta: { exposure: 50, masks: [{}] } }, { name: '', delta: { exposure: 1 } }] });
  const read = importMyStyles([], hostile, () => 'h');
  assert.deepEqual(read.styles[0].delta, { exposure: 1 });
  assert.equal(read.skipped, 1);
});

test('genre from what the pipeline found; unknown stays unknown; this photo\'s genre is listed first', () => {
  assert.deepEqual(genresForPhoto('bird', ['bird in flight']), ['birds-in-flight', 'birds', 'perched-birds']);
  assert.deepEqual(genresForPhoto('bird', []), ['birds', 'perched-birds', 'birds-in-flight'], 'a bird of unknown pose is "birds", never assumed perched');
  assert.deepEqual(genresForPhoto('aircraft'), ['aircraft-motorsport']);
  assert.deepEqual(genresForPhoto(null), []);
  assert.deepEqual(genresForPhoto('scene'), []);
  const all = [...BUILT_IN_STYLES, warm];
  const { forPhoto, others } = orderStyles(all, genresForPhoto('landscape'));
  assert.equal(forPhoto[0].id, 'mine:warm', 'your own style for the genre comes first');
  assert.ok(forPhoto.every((s) => s.genres.includes('landscape') || s.genres.includes('golden-hour')));
  assert.equal(forPhoto.length + others.length, all.length);
});

test('built-in styles carry no sharpening or denoise and stay inside the style limits', () => {
  assert.ok(BUILT_IN_STYLES.length >= 30);
  for (const s of BUILT_IN_STYLES) {
    assert.ok(!('sharpen' in s.delta) && !('denoise' in s.delta));
    assert.deepEqual(cleanDelta(s.delta), s.delta);
  }
});

test('a community pack is refused below the people bar and keeps numbers and fixed words only', () => {
  const pack = (minPeople: number, people: number) => JSON.stringify({
    format: 'kestrel-styles-pack', version: 1, revision: 3, day: '2026-11-30', privacy: { minPeople, epsilon: 1, delta: 1e-6 },
    styles: [{ id: 'landscape-bright-and-clean', name: 'Bright and clean', genres: ['landscape'], delta: { exposure: 0.3, sharpen: 1 }, people, photos: 900 }],
  });
  const ok = parseStylesPack(pack(PACK_MIN_PEOPLE, 40))!;
  assert.equal(ok.styles[0].id, 'community:landscape-bright-and-clean');
  assert.deepEqual(ok.styles[0].delta, { exposure: 0.3 });
  assert.equal(ok.styles[0].source, 'community');
  assert.equal(parseStylesPack(pack(PACK_MIN_PEOPLE, 10))!.styles.length, 0, 'a style with too few people is left out');
  assert.equal(parseStylesPack(pack(5, 40)), null, 'a pack that states a lower bar is refused');
  assert.equal(parseStylesPack('nope'), null);
});

test('preview recipe holds only the style sliders, never masks or heal', () => {
  const r = previewRecipe(edit({ contrast: 0.2, masks: [], heal: [] } as Partial<PhotoEdit>), { warmth: 0.3 });
  assert.equal(r.contrast, 0.2);
  assert.equal(r.warmth, 0.3);
  assert.equal('masks' in r || 'heal' in r, false);
  assert.deepEqual(styledPatch({ values: {} }, warm, 0), { warmth: 0, exposure: 0, contrast: 0 });
});
