import assert from 'node:assert/strict';
import test from 'node:test';
import { createMask, createSubjectMask, validMasks, type Mask, type SubjectGrid } from './maskTypes';
import {
  STYLE_AREA_LIMITS, areaStepsFromRecipe, areasStillApplied, cleanAreaSteps, isStyleAreaMask, planStyleAreas, scaledAreaEdit,
  styleAreasOn, withoutStyleAreas, type StyleAreaStep,
} from './styleAreas';
import { AREA_STYLES, exportMyStyles, importMyStyles, parseMyStyles, saveMyStyle, serialiseMyStyles, parseStylesPack } from './styles';

const grid: SubjectGrid = { w: 8, h: 8, data: Buffer.from(new Uint8Array(64).fill(200)).toString('base64') };
const trusted = { subject: { grid, confidence: 'high' as const, method: 'focus-and-separation' }, framingKey: 'k' };
const rough = { subject: { grid, confidence: 'low' as const, method: 'focus-and-separation' }, framingKey: 'k' };
const none = { subject: null, framingKey: 'k' };
const pop: StyleAreaStep[] = [
  { area: 'subject', edit: { exposure: 0.2, texture: 0.3 } },
  { area: 'background', edit: { exposure: -0.4 } },
];
const sky: StyleAreaStep[] = [{ area: 'sky', edit: { exposure: -0.4, contrast: 0.3 } }];
const mine: Mask = { ...createMask('radial', 'v3-area-1'), edit: { exposure: 0.5 } };
const autoSubject: Mask = { ...createSubjectMask('auto-subject', grid, 'k', 'high'), edit: { exposure: 0.2 } };

test('steps are cleaned: known areas once each, in order, clamped, empty ones dropped', () => {
  const steps = cleanAreaSteps([
    { area: 'sky', edit: { exposure: -9, sharpen: 1, contrast: 0.2 } },
    { area: 'moon', edit: { exposure: 1 } },
    { area: 'subject', edit: { exposure: 0 } },
    { area: 'background', edit: { clarity: Number.NaN, texture: -0.3 } },
    { area: 'sky', edit: { exposure: 0.1 } },
    'nonsense',
  ]);
  assert.deepEqual(steps, [
    { area: 'background', edit: { texture: -0.3 } },
    { area: 'sky', edit: { exposure: -STYLE_AREA_LIMITS.exposure, contrast: 0.2 } },
  ]);
  assert.deepEqual(cleanAreaSteps(null), []);
});

test('a style with subject and background areas places both on a trusted subject, with the person\'s masks untouched', () => {
  const plan = planStyleAreas([mine, autoSubject], pop, 1, trusted);
  assert.deepEqual(plan.placed, ['subject', 'background']);
  assert.deepEqual(plan.skipped, []);
  assert.ok(validMasks(plan.masks));
  assert.deepEqual(plan.masks.slice(0, 2), [mine, autoSubject], 'the person\'s and Auto\'s masks come first, unchanged');
  const back = plan.masks.find((m) => m.id === 'style-area-background')!;
  assert.equal(back.invert, true);
  assert.deepEqual(back.edit, { exposure: -0.4 });
});

test('Strength scales the areas and never compounds; 0 takes them off', () => {
  const once = planStyleAreas([mine], pop, 1, trusted).masks;
  const half = planStyleAreas(once, pop, 0.5, trusted);
  assert.deepEqual(half.masks.find((m) => m.id === 'style-area-subject')!.edit, { exposure: 0.1, texture: 0.15 });
  assert.equal(half.masks.filter(isStyleAreaMask).length, 2, 'replaced, not stacked');
  assert.deepEqual(planStyleAreas(half.masks, pop, 0, trusted).masks, [mine]);
  assert.deepEqual(planStyleAreas(once, [], 1, trusted).masks, [mine], 'a style without areas takes earlier style areas off');
});

test('no subject, or one found only roughly: subject and background steps are skipped with the reason, never guessed', () => {
  assert.deepEqual(planStyleAreas([], pop, 1, none).skipped, [{ area: 'subject', reason: 'noSubject' }, { area: 'background', reason: 'noSubject' }]);
  const plan = planStyleAreas([], [...pop, ...sky], 1, rough);
  assert.deepEqual(plan.skipped.map((s) => s.reason), ['lowConfidence', 'lowConfidence']);
  assert.deepEqual(plan.placed, ['sky'], 'the sky needs no subject');
});

test('the sky is a gradient from the top limited to the bright tones (a helper mask), and goes away whole', () => {
  const plan = planStyleAreas([mine], sky, 1, none);
  assert.deepEqual(plan.placed, ['sky']);
  const skyMask = plan.masks.find((m) => m.id === 'style-area-sky')!;
  assert.equal(skyMask.kind, 'linear');
  assert.equal(skyMask.kind === 'linear' && skyMask.y1, 0);
  assert.ok(skyMask.parts?.some((p) => p.mode === 'intersect'));
  const helper = plan.masks.find((m) => m.id.startsWith('style-area-sky~'));
  assert.ok(helper && helper.kind === 'tonal' && helper.low === 0.45 && helper.high === 1);
  assert.deepEqual(withoutStyleAreas(plan.masks), [mine]);
});

test('at six layers there is no room: the step is skipped as full', () => {
  const six = Array.from({ length: 6 }, (_, i) => ({ ...createMask('radial', `v3-area-${i + 1}`), edit: { exposure: 0.1 } }));
  assert.deepEqual(planStyleAreas(six, pop, 1, trusted).skipped.map((s) => s.reason), ['full', 'full']);
});

test('still applied while the areas are what the style placed; a hand change to one is not', () => {
  const masks = planStyleAreas([mine], pop, 0.5, trusted).masks;
  assert.equal(areasStillApplied(masks, pop, 0.5), true);
  assert.equal(areasStillApplied(masks, pop, 1), false);
  const changed = masks.map((m) => (m.id === 'style-area-subject' ? { ...m, edit: { exposure: 0.4 } } : m));
  assert.equal(areasStillApplied(changed, pop, 0.5), false);
  // A step skipped on this photo does not count against it.
  assert.equal(areasStillApplied(planStyleAreas([], pop, 1, none).masks, pop, 1), true);
  assert.deepEqual(scaledAreaEdit({ exposure: 0.25 }, 0.5), { exposure: 0.13 });
});

test('saving my style keeps the style areas and my own Subject and Background layers, never hand-placed shapes', () => {
  const placed = planStyleAreas([mine], sky, 1, none).masks;
  const ownBackground: Mask = { ...createSubjectMask('v3-area-2', grid, 'k', 'high'), invert: true, edit: { exposure: -0.3, contrast: 0.1 } };
  const steps = areaStepsFromRecipe([...placed, ownBackground, autoSubject]);
  assert.deepEqual(steps, [{ area: 'background', edit: { exposure: -0.3, contrast: 0.1 } }, { area: 'sky', edit: { exposure: -0.4, contrast: 0.3 } }]);
  assert.deepEqual(styleAreasOn(placed), [{ area: 'sky', edit: { exposure: -0.4, contrast: 0.3 } }]);
  assert.deepEqual(areaStepsFromRecipe([mine, autoSubject]), [], 'an oval and Auto\'s own masks are not a style');
});

test('my styles keep their areas through saving, storage, export and import; an areas-only style is a style', () => {
  const list = saveMyStyle([], 'Pop', {}, ['birds'], 'mine-1', undefined, pop)!;
  assert.ok(list);
  assert.deepEqual(list[0].areas, pop);
  assert.deepEqual(parseMyStyles(serialiseMyStyles(list))[0].areas, pop);
  const file = exportMyStyles(list);
  assert.doesNotMatch(file, /masks|framing|grid/, 'a style file carries area names and numbers, never a photo\'s mask');
  const back = importMyStyles([], file, () => 'mine-2');
  assert.deepEqual(back.styles[0].areas, pop);
  assert.equal(saveMyStyle([], 'Empty', {}, [], 'mine-3', undefined, []), null);
});

test('the built-in area styles are valid styles, and a community pack may carry areas', () => {
  assert.deepEqual(AREA_STYLES.map((s) => s.id), ['built-in:areas:dramatic-sky', 'built-in:areas:subject-pop', 'built-in:areas:soft-background']);
  for (const style of AREA_STYLES) assert.deepEqual(cleanAreaSteps(style.areas), style.areas, style.id);
  const pack = parseStylesPack(JSON.stringify({
    format: 'kestrel-styles-pack', version: 1, revision: 3, day: '2026-12-01', privacy: { minPeople: 25 },
    styles: [{ id: 'sky-moody', name: 'Moody sky', genres: ['landscape'], delta: {}, areas: [{ area: 'sky', edit: { exposure: -0.3 } }], people: 30, photos: 400 }],
  }));
  assert.deepEqual(pack?.styles[0].areas, [{ area: 'sky', edit: { exposure: -0.3 } }]);
});
