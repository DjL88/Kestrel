import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  developTimeoutMs,
  countsOf, detectKind, measuredTopIds, editOrder, exportFileName, fitLongEdge, focusBoxFrom, kindFromHead, kindFromName, patchKey,
  mergeManual, patchRecipe, photoKey, poolSize, recipeWithParts, recipeWithStrength, sanitisePersisted, UndoHistory, type EditStep,
} from './helpers';
import { brushLayer, ovalLayer } from '../../core/v3Masks';
import { NEUTRAL_MIXER, type CurvePoint } from '../../core/curveMixer';
import type { HealSpot } from '../../core/heal';
import type { Mask } from '../../core/maskTypes';
import type { V3EditState, V3Photo } from '../contract';

const bytes = (...values: (number | string)[]) => {
  const out: number[] = [];
  for (const value of values) {
    if (typeof value === 'number') out.push(value);
    else for (const ch of value) out.push(ch.charCodeAt(0));
  }
  while (out.length < 32) out.push(0);
  return new Uint8Array(out);
};
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe1);
const PNG = bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a);
const WEBP = bytes('RIFF', 0, 0, 0, 0, 'WEBP');
const HEIC = bytes(0, 0, 0, 24, 'ftyp', 'heic', 0, 0, 0, 0, 'mif1', 'heic');
const AVIF = bytes(0, 0, 0, 24, 'ftyp', 'avif', 0, 0, 0, 0, 'mif1', 'avif');
const CR3 = bytes(0, 0, 0, 24, 'ftyp', 'crx ', 0, 0, 0, 1, 'crx ', 'isom');
const TIFF_LE = bytes('II', 42, 0, 8, 0, 0, 0);
const TIFF_BE = bytes('MM', 0, 42, 0, 0, 0, 8);

test('kind from the name', () => {
  assert.equal(kindFromName('DSC_0001.NEF'), 'raw');
  assert.equal(kindFromName('a.cr3'), 'raw');
  assert.equal(kindFromName('a.dng'), 'raw');
  assert.equal(kindFromName('IMG_1.HEIC'), 'heic');
  assert.equal(kindFromName('x.hif'), 'heic');
  assert.equal(kindFromName('x.JPG'), 'jpeg');
  assert.equal(kindFromName('x.jpeg'), 'jpeg');
  assert.equal(kindFromName('x.png'), 'png');
  assert.equal(kindFromName('x.webp'), 'webp');
  assert.equal(kindFromName('x.avif'), 'avif');
  assert.equal(kindFromName('x.tif'), 'unsupported');
  assert.equal(kindFromName('notes.txt'), 'unsupported');
  assert.equal(kindFromName('noextension'), 'unsupported');
});

test('kind from the first bytes', () => {
  assert.equal(kindFromHead(JPEG), 'jpeg');
  assert.equal(kindFromHead(PNG), 'png');
  assert.equal(kindFromHead(WEBP), 'webp');
  assert.equal(kindFromHead(HEIC), 'heic');
  assert.equal(kindFromHead(AVIF), 'avif');
  assert.equal(kindFromHead(CR3), 'raw');
  assert.equal(kindFromHead(TIFF_LE), 'raw');
  assert.equal(kindFromHead(TIFF_BE), 'raw');
  assert.equal(kindFromHead(bytes('hello world')), null);
  assert.equal(kindFromHead(new Uint8Array(0)), null);
});

test('detectKind: bytes win where they are certain, names where they are not', () => {
  assert.equal(detectKind('IMG_1.jpg', HEIC), 'heic', 'a HEIC renamed .jpg by a transfer tool');
  assert.equal(detectKind('DSC_1.NEF', TIFF_LE), 'raw');
  assert.equal(detectKind('A.CR3', CR3), 'raw');
  assert.equal(detectKind('DSC_1.NEF', JPEG), 'jpeg', 'a RAW name over plain JPEG bytes');
  assert.equal(detectKind('scan.tif', TIFF_LE), 'unsupported', 'TIFF import is not offered');
  assert.equal(detectKind('photo.png', JPEG), 'jpeg');
  assert.equal(detectKind('photo.jpg', bytes('garbage')), 'jpeg', 'unknown bytes keep the name');
  assert.equal(detectKind('photo.jpg', null), 'jpeg');
  assert.equal(detectKind('notes.txt', bytes('text')), 'unsupported');
  assert.equal(detectKind('mystery', PNG), 'png');
});

test('photo key is name, size and last-modified', () => {
  assert.equal(photoKey({ name: 'a.nef', size: 10, lastModified: 5 }), 'a.nef|10|5');
  assert.notEqual(photoKey({ name: 'a.nef', size: 10, lastModified: 5 }), photoKey({ name: 'a.nef', size: 10, lastModified: 6 }));
});

test('pool size is the core budget\'s import lane while importing alone: the screen reserve kept, at most 8', () => {
  assert.equal(poolSize(1), 1);
  assert.equal(poolSize(4), 3);
  assert.equal(poolSize(8), 6);
  assert.equal(poolSize(16), 8);
  assert.equal(poolSize(32), 8);
  assert.equal(poolSize(undefined), 3);
  assert.equal(poolSize(Number.NaN), 3);
});

test('fitLongEdge keeps the shape and never enlarges', () => {
  assert.deepEqual(fitLongEdge(8256, 5504, 2560), { width: 2560, height: 1707 });
  assert.deepEqual(fitLongEdge(4000, 6000, 512), { width: 341, height: 512 });
  assert.deepEqual(fitLongEdge(300, 200, 512), { width: 300, height: 200 });
  assert.deepEqual(fitLongEdge(300, 200, null), { width: 300, height: 200 });
});

test('focus box from the camera area', () => {
  assert.deepEqual(focusBoxFrom({ x: 0.4, y: 0.3, width: 0.1, height: 0.2 }), { x: 0.4, y: 0.3, w: 0.1, h: 0.2 });
  assert.equal(focusBoxFrom(null), null);
  assert.equal(focusBoxFrom(undefined), null);
  assert.equal(focusBoxFrom({ x: 0.9, y: 0.3, width: 0.5, height: 0.2 }), null);
  assert.equal(focusBoxFrom({ x: 0.1, y: 0.1, width: 0, height: 0.2 }), null);
  assert.equal(focusBoxFrom({ x: Number.NaN, y: 0.1, width: 0.1, height: 0.2 }), null);
});

test('export file names never collide', () => {
  const used = new Set<string>();
  assert.equal(exportFileName('DSC_0001.NEF', 'jpeg', used), 'DSC_0001-inflight.jpg');
  assert.equal(exportFileName('DSC_0001.JPG', 'jpeg', used), 'DSC_0001-inflight-2.jpg');
  assert.equal(exportFileName('DSC_0001.heic', 'jpeg', used), 'DSC_0001-inflight-3.jpg');
  assert.equal(exportFileName('DSC_0002.NEF', 'tiff16', used), 'DSC_0002-inflight.tif');
  assert.equal(exportFileName('noext', 'jpeg', new Set()), 'noext-inflight.jpg');
  assert.equal(exportFileName('a:b.jpg', 'jpeg', new Set()), 'a_b-inflight.jpg');
});

test('undo history: push, undo, redo, and a new change clears redo', () => {
  const history = new UndoHistory<number>(0);
  assert.equal(history.canUndo, false);
  history.push(1, undefined, 0);
  history.push(2, undefined, 10);
  assert.equal(history.present, 2);
  assert.equal(history.undo(), 1);
  assert.equal(history.undo(), 0);
  assert.equal(history.undo(), null);
  assert.equal(history.present, 0);
  assert.equal(history.redo(), 1);
  assert.equal(history.canRedo, true);
  history.push(5, undefined, 20);
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(), null);
  assert.equal(history.present, 5);
});

test('undo history: a dragged control is one step, a pause makes another', () => {
  const history = new UndoHistory<number>(0, 100, 700);
  history.push(1, 'strength', 0);
  history.push(2, 'strength', 100);
  history.push(3, 'strength', 200);
  assert.equal(history.present, 3);
  assert.equal(history.undo(), 0, 'the whole drag undoes at once');
  assert.equal(history.redo(), 3);
  history.push(4, 'strength', 2000);
  assert.equal(history.undo(), 3, 'after a pause it is a new step');
  history.push(5, 'patch:exposure', 2100);
  history.push(6, 'patch:shadows', 2150);
  assert.equal(history.undo(), 5, 'a different control is a new step');
});

test('undo history: a merge never follows an undo', () => {
  const history = new UndoHistory<number>(0);
  history.push(1, 'strength', 0);
  history.undo();
  history.push(2, 'strength', 10);
  assert.equal(history.undo(), 0);
});

test('undo history keeps at most its limit', () => {
  const history = new UndoHistory<number>(0, 3);
  for (let i = 1; i <= 10; i += 1) history.push(i, undefined, i * 1000);
  let steps = 0;
  while (history.undo() !== null) steps += 1;
  assert.equal(steps, 3);
  assert.equal(history.present, 7);
});

test('undo history of edit steps holds the recipe objects as given', () => {
  const a: EditStep = { recipe: { exposure: 0, warmth: 0, colour: 0 }, strength: 0 };
  const b: EditStep = { recipe: { exposure: 1, warmth: 0, colour: 0 }, strength: 1 };
  const history = new UndoHistory<EditStep>(a);
  history.push(b);
  assert.equal(history.undo(), a);
});

const edit = (status: V3EditState['status']): V3EditState => ({
  status, progress: 0, auto: null, recipe: null, strength: 1, beforeUrl: null, afterUrl: null, maskUrl: null, fromSensor: false, pixels: null, message: null,
});
const photo = (id: string, stage: V3Photo['stage'], picked = false, status: V3EditState['status'] = 'none', score?: number): V3Photo => ({
  id, name: `${id}.jpg`, size: 1, kind: 'jpeg', stage, exif: {}, thumbUrl: null,
  measures: score === undefined ? null : {
    peakSharpness: 0, focusSharpness: null, exposure: 0, clippedHighlights: 0, clippedShadows: 0, noise: 0, separation: 0,
    dhash: '0000000000000000', meanLab: [0, 0, 0], score, reasons: [],
  },
  groupId: id, groupRank: 0, groupSize: 1, scene: 0, tier: null, decision: null, rating: 0, picked, edit: edit(status), problem: null,
});

test('snapshot counts', () => {
  const counts = countsOf([
    photo('a', 'measured', true, 'ready'),
    photo('b', 'measured', true, 'left-as-shot'),
    photo('c', 'measured', true, 'developing'),
    photo('d', 'arriving'),
    photo('e', 'unreadable'),
    photo('f', 'measured', false, 'failed'),
  ]);
  assert.deepEqual(counts, { total: 6, measured: 4, arriving: 1, unreadable: 1, picks: 3, edited: 2 });
  assert.deepEqual(countsOf([]), { total: 0, measured: 0, arriving: 0, unreadable: 0, picks: 0, edited: 0 });
});

test('stored values are checked, never trusted', () => {
  assert.equal(sanitisePersisted(null), null);
  assert.equal(sanitisePersisted('x'), null);
  assert.deepEqual(sanitisePersisted({ decision: 'keep', rating: 4, picked: true, recipe: { exposure: 1, warmth: 0, colour: 0 }, strength: 0.5 }),
    { decision: 'keep', rating: 4, picked: true, recipe: { exposure: 1, warmth: 0, colour: 0 }, strength: 0.5 });
  assert.deepEqual(sanitisePersisted({ decision: 'maybe', rating: 9, picked: 'yes', recipe: { exposure: 'a' }, strength: 7 }),
    { decision: null, rating: 0, picked: false, recipe: null, strength: 1 });
  assert.deepEqual(sanitisePersisted({ rating: 2.5, recipe: [1, 2] }), { decision: null, rating: 0, picked: false, recipe: null, strength: 1 });
});

test('patchRecipe makes a new object and removes undefined keys', () => {
  const base = { exposure: 0, warmth: 0, colour: 0, shadows: 0.5 };
  const next = patchRecipe(base, { exposure: 1, shadows: undefined });
  assert.notEqual(next, base);
  assert.deepEqual(next, { exposure: 1, warmth: 0, colour: 0 });
  assert.deepEqual(base, { exposure: 0, warmth: 0, colour: 0, shadows: 0.5 });
  assert.equal(patchKey({ warmth: 1, exposure: 2 }), patchKey({ exposure: 0, warmth: 0 }));
  assert.notEqual(patchKey({ warmth: 1 }), patchKey({ exposure: 1 }));
});

test('edit order: best score first, import order breaks ties', () => {
  const order = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
  const ids = editOrder([photo('a', 'measured', true, 'none', 50), photo('b', 'measured', true, 'none', 80), photo('c', 'measured', true, 'none', 50), photo('d', 'measured')],
    (id) => order.get(id) ?? 0);
  assert.deepEqual(ids, ['b', 'a', 'c', 'd']);
});

test('engine files never use file-system write APIs or name model paths', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const self = fileURLToPath(import.meta.url);
  const banned = [['show', 'SaveFilePicker'].join(''), ['create', 'Writable'].join(''), ['/mod', 'els/'].join(''), ['.on', 'nx'].join(''), ['onnx', 'runtime'].join('')];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!name.endsWith('.ts') || path === self) continue;
    const source = readFileSync(path, 'utf8');
    for (const word of banned) assert.equal(source.includes(word), false, `${name} mentions ${word}`);
  }
});

test('Strength scales only the automatic edit: hand changes stay on top and survive Undo history steps', () => {
  const auto = { exposure: 4, warmth: 0.2, colour: 0, shadows: 1 };
  const manual = mergeManual(mergeManual(undefined, { exposure: 4.4 }), { warmth: 0.5 });
  assert.deepEqual(manual, { exposure: 4.4, warmth: 0.5 });
  const at80 = recipeWithStrength(auto, 0.8, manual);
  assert.equal(at80.exposure, 4.4, 'the hand exposure is kept');
  assert.equal(at80.warmth, 0.5, 'the hand warmth is kept');
  assert.equal(at80.shadows, 0.8, 'the automatic part is scaled');
  assert.deepEqual(recipeWithStrength(auto, 1, undefined), auto);
  assert.deepEqual(mergeManual({ exposure: 1 }, { exposure: undefined }), {});
});

test('stored hand changes are checked: only plain keys with finite numbers, and only with a recipe', () => {
  const recipe = { exposure: 1, warmth: 0, colour: 0 };
  assert.deepEqual(sanitisePersisted({ recipe, strength: 0.5, manual: { exposure: 1.2, warmth: 'x', __proto__x: 1, shadows: Infinity } })?.manual,
    { exposure: 1.2 });
  assert.equal(sanitisePersisted({ recipe, manual: { warmth: 'x' } })?.manual, undefined);
  assert.equal(sanitisePersisted({ recipe: null, manual: { exposure: 1 } })?.manual, undefined);
});

test('stored hand-made curve, mixer, masks and heal spots survive reopening and the next Strength change', () => {
  // The shapes the V3 tools write: CurveTool (points), MixerTool (eight bands), LocalTool (v3Masks layers), HealTool (spots).
  const curve: CurvePoint[] = [[0, 0.05], [0.5, 0.6], [1, 0.95]];
  const mixer = NEUTRAL_MIXER();
  mixer.saturation[5] = 0.4;
  const oval = ovalLayer('v3-area-1');
  const brush = brushLayer('v3-area-2');
  assert.ok(oval.ok && brush.ok);
  const masks: Mask[] = [
    { ...oval.mask, edit: { exposure: 0.3 } },
    { ...brush.mask, kind: 'brush', strokes: [{ radius: 0.02, erase: false, points: [0.1, 0.2, 0.15, 0.25] }], edit: { clarity: 0.4 } } as Mask,
  ];
  const heal: HealSpot[] = [{ id: 'spot-1', x: 0.4, y: 0.4, sx: 0.45, sy: 0.42, r: 0.015, mode: 'heal', feather: 0.5 }];
  const manual = { exposure: 0.6, curve, mixer, masks, heal };
  const auto = { exposure: 1, warmth: 0.2, colour: 0, shadows: 0.5 };
  const recipe = recipeWithParts(auto, 0.8, manual, []);
  // Through JSON, as storage does.
  const stored = JSON.parse(JSON.stringify({ decision: 'keep', rating: 0, picked: false, recipe, strength: 0.8, manual }));
  const back = sanitisePersisted(stored);
  assert.deepEqual(back?.manual, manual, 'every hand change comes back');
  const after = recipeWithParts(auto, 0.5, back?.manual, []);
  assert.deepEqual(after.curve, curve);
  assert.deepEqual(after.mixer, mixer);
  assert.deepEqual(after.masks, masks);
  assert.deepEqual(after.heal, heal);
  assert.equal(after.exposure, 0.6);
  assert.equal(after.shadows, 0.25, 'only the automatic part is scaled');
});

test('stored hand-made curve, mixer, masks and heal spots are checked: malformed ones are dropped, never trusted', () => {
  const recipe = { exposure: 1, warmth: 0, colour: 0 };
  const read = (manual: unknown) => sanitisePersisted({ recipe, manual })?.manual;
  assert.deepEqual(read({ exposure: 0.2, curve: [[0.5, 0.5]] }), { exposure: 0.2 }, 'a one-point curve');
  assert.deepEqual(read({ exposure: 0.2, curve: [[0, 0], [0.5, Number.NaN], [1, 1]] }), { exposure: 0.2 }, 'a non-finite point');
  assert.deepEqual(read({ exposure: 0.2, mixer: { hue: [1], saturation: [], luminance: [] } }), { exposure: 0.2 }, 'a short mixer');
  assert.deepEqual(read({ exposure: 0.2, masks: [{ id: 'm', kind: 'radial', cx: 'x' }] }), { exposure: 0.2 }, 'a broken mask');
  assert.deepEqual(read({ exposure: 0.2, heal: [{ id: 's', x: 2, y: 0, sx: 0, sy: 0, r: 0.01, mode: 'heal' }] }), { exposure: 0.2 }, 'a spot off the picture');
  assert.deepEqual(read({ exposure: 0.2, grade: { shadows: 1 }, nested: { a: 1 }, list: [1, 2] }), { exposure: 0.2 }, 'unknown objects');
  assert.equal(read({ masks: 'x', heal: {} }), undefined);
  // An empty list is a real hand change (it keeps Auto's masks away), so it is kept.
  assert.deepEqual(read({ masks: [], heal: [] }), { masks: [], heal: [] });
});

test('measured Best: the best-measured frame of each group, whatever the person starred or set aside', () => {
  const tops = measuredTopIds([
    { id: 'a', groupId: 'g1', score: 0.9, order: 0 },
    { id: 'b', groupId: 'g1', score: 0.7, order: 1 },
    { id: 'c', groupId: 'g2', score: 0.5, order: 2 },
    { id: 'd', groupId: 'g2', score: 0.5, order: 3 },
  ]);
  assert.deepEqual([...tops].sort(), ['a', 'c']);
});

test('a RAW develop is allowed longer for a larger file, from 240 s up to at most 10 min', () => {
  assert.equal(developTimeoutMs(24 * 1024 * 1024), 240_000);
  assert.equal(developTimeoutMs(40 * 1024 * 1024), 240_000);
  assert.equal(developTimeoutMs(60 * 1024 * 1024), 360_000);
  assert.equal(developTimeoutMs(500 * 1024 * 1024), 600_000);
  assert.equal(developTimeoutMs(Number.NaN), 240_000);
});

test('a pick\'s route (by hand or with Auto) is kept with it and read back; anything else is dropped', () => {
  assert.equal(sanitisePersisted({ picked: true, recipe: null, byHand: true })?.byHand, true);
  assert.equal(sanitisePersisted({ picked: true, recipe: null, byHand: false })?.byHand, false);
  assert.equal(sanitisePersisted({ picked: true, recipe: null, byHand: 'yes' })?.byHand, undefined);
  assert.equal(sanitisePersisted({ picked: true, recipe: null })?.byHand, undefined);
});

test('a kept Auto result comes back with its recipe; a broken one, or one without a recipe, is dropped, never trusted', () => {
  const auto = {
    recipe: { exposure: 1, warmth: 0.2, colour: 0 }, steps: [{ key: 'lift', value: 0.4 }], verdict: 'improved', reason: null,
    subject: { grid: { w: 2, h: 1, data: 'AAA=' }, box: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, confidence: 'high', method: 'focus-box', coverage: 0.2 },
    denoise: { global: 0.5, background: 0, subject: 0 },
  };
  const base = { decision: 'keep', rating: 3, picked: true, recipe: { exposure: 1, warmth: 0.2, colour: 0 }, strength: 1 };
  assert.deepEqual(sanitisePersisted({ ...base, auto })?.auto, auto);
  assert.equal(sanitisePersisted({ ...base, recipe: null, auto })?.auto, undefined, 'no recipe: nothing was prepared');
  assert.equal(sanitisePersisted({ ...base, auto: { ...auto, verdict: 'great' } })?.auto, undefined);
  assert.equal(sanitisePersisted({ ...base, auto: { ...auto, recipe: { exposure: 'x' } } })?.auto, undefined);
  assert.equal(sanitisePersisted({ ...base, auto: { ...auto, subject: { grid: null, box: auto.subject.box } } })?.auto, undefined);
  assert.equal(sanitisePersisted({ ...base, auto: { ...auto, denoise: {} } })?.auto, undefined);
  assert.equal(sanitisePersisted({ ...base, auto: { ...auto, subject: null } })?.auto?.subject, null, 'no subject found is kept as none');
});
