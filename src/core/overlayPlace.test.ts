import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alignPlace, changeShapeFinish, copyOverlay, nudgePlace, overtypeRows, pasteOverlay, safeAreaFor, SAFE_MARGIN, shownLines, snapPlace,
} from './overlayPlace';
import { DEFAULT_ROWS_BLOCK, readRowsBlock, type OverlayFacts } from './overlayRows';
import { addShape, applyFinish, cleanFinish, DEFAULT_FINISH, finishOf, newShareDoc, photoShare, type ShareFinish } from './shareDoc';

const near = (a: number, b: number, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);
const facts: OverlayFacts = { title: 'Red kite', make: 'Nikon', model: 'Nikon Z 8', exposureTime: 1 / 2000, fNumber: 5.6, iso: 400, place: 'Gigrin Farm' };

test('snap: a part dropped near the centre lands exactly on it, with a solid centre guide on each axis', () => {
  const r = snapPlace({ x: 0.51, y: 0.485, half: { w: 0.1, h: 0.05 } });
  assert.equal(r.x, 0.5);
  assert.equal(r.y, 0.5);
  assert.deepEqual(r.guides.map((g) => `${g.axis}:${g.kind}`), ['x:centre', 'y:centre']);
});

test('snap: thirds, and the safe edges measured at the box edge (not its centre), as V2 did', () => {
  const third = snapPlace({ x: 0.34, y: 0.7, half: { w: 0.05, h: 0.02 } });
  near(third.x, 1 / 3);
  assert.equal(third.guides[0].kind, 'third');
  // The box's left edge sits on the 8% safe margin: its centre is 8% + half its width.
  const left = snapPlace({ x: 0.19, y: 0.4, half: { w: 0.1, h: 0.02 } });
  near(left.x, SAFE_MARGIN + 0.1);
  assert.deepEqual(left.guides.find((g) => g.axis === 'x'), { axis: 'x', at: SAFE_MARGIN, kind: 'safe' });
});

test('snap: a Story keeps the text clear of the app\'s own buttons (bigger bottom safe area)', () => {
  const story = safeAreaFor({ preset: 'story' });
  assert.equal(safeAreaFor({ preset: 'frame' }).bottom, SAFE_MARGIN);
  assert.equal(safeAreaFor({ preset: 'ig45' }).bottom, SAFE_MARGIN);
  assert.equal(story.bottom, 0.2);
  assert.equal(safeAreaFor({ preset: 'tiktok' }).top, 0.14);
  const r = snapPlace({ x: 0.3, y: 0.74, half: { w: 0.1, h: 0.04 }, safe: story });
  near(r.y, 1 - story.bottom - 0.04);
  assert.deepEqual(r.guides.find((g) => g.axis === 'y'), { axis: 'y', at: 0.8, kind: 'safe' });
});

test('snap: lines up with the other overlay (left edges, and a clean gap below it)', () => {
  const peer = { left: 0.12, right: 0.42, top: 0.7, bottom: 0.78 };
  const edges = snapPlace({ x: 0.225, y: 0.45, half: { w: 0.1, h: 0.03 }, peer, threshold: 0.012 });
  near(edges.x, 0.22);
  assert.equal(edges.guides.find((g) => g.axis === 'x')?.kind, 'peer');
  const below = snapPlace({ x: 0.6, y: 0.83, half: { w: 0.1, h: 0.03 }, peer, gap: 0.02, threshold: 0.012 });
  near(below.y, 0.78 + 0.02 + 0.03);
});

test('snap off (or Alt): exactly where it was let go, kept inside the photo, no guides', () => {
  const r = snapPlace({ x: 0.505, y: 0.999, half: { w: 0.1, h: 0.05 }, enabled: false });
  assert.equal(r.x, 0.505);
  assert.equal(r.y, 0.95);
  assert.deepEqual(r.guides, []);
});

test('snap: far from every target stays put', () => {
  const r = snapPlace({ x: 0.43, y: 0.58, half: { w: 0.02, h: 0.02 } });
  assert.equal(r.x, 0.43);
  assert.equal(r.y, 0.58);
  assert.equal(r.guides.length, 0);
});

test('line up on a nine point moves only that axis (left keeps the bottom row; top keeps the left column)', () => {
  const at = { at: 'bottom-right' as const, free: null };
  assert.deepEqual(alignPlace(at, 'left', { x: 0.8, y: 0.9 }, { w: 0.1, h: 0.05 }), { at: 'bottom-left', free: null });
  assert.deepEqual(alignPlace(at, 'centre', { x: 0.8, y: 0.9 }, { w: 0.1, h: 0.05 }), { at: 'bottom', free: null });
  assert.deepEqual(alignPlace({ at: 'bottom-left', free: null }, 'top', { x: 0.2, y: 0.9 }, { w: 0.1, h: 0.05 }), { at: 'top-left', free: null });
  assert.deepEqual(alignPlace({ at: 'left', free: null }, 'middle', { x: 0.2, y: 0.5 }, { w: 0.1, h: 0.05 }), { at: 'left', free: null });
});

test('line up a freely placed part: the moved axis goes to the safe edge or centre, the other stays', () => {
  const free = { at: 'bottom-left' as const, free: { x: 0.37, y: 0.61 } };
  assert.deepEqual(alignPlace(free, 'right', { x: 0.37, y: 0.61 }, { w: 0.1, h: 0.05 }), { at: 'bottom-left', free: { x: 0.82, y: 0.61 } });
  assert.deepEqual(alignPlace(free, 'middle', { x: 0.37, y: 0.61 }, { w: 0.1, h: 0.05 }), { at: 'bottom-left', free: { x: 0.37, y: 0.5 } });
  assert.deepEqual(alignPlace(free, 'bottom', { x: 0.37, y: 0.61 }, { w: 0.1, h: 0.05 }), { at: 'bottom-left', free: { x: 0.37, y: 1 - SAFE_MARGIN - 0.05 } });
});

test('nudge: moves from where it is drawn, becomes free, and never leaves the photo', () => {
  assert.deepEqual(nudgePlace({ at: 'bottom-left', free: null }, { x: 0.2, y: 0.85 }, { w: 0.1, h: 0.05 }, 0.01, 0), { at: 'bottom-left', free: { x: 0.21, y: 0.85 } });
  assert.deepEqual(nudgePlace({ at: 'bottom-left', free: null }, { x: 0.12, y: 0.94 }, { w: 0.1, h: 0.05 }, -0.05, 0.05), { at: 'bottom-left', free: { x: 0.1, y: 0.95 } });
});

test('copy and paste: rows, look, box, watermark and place travel; the border stays the target\'s', () => {
  const from: ShareFinish = cleanFinish({
    overlay: { ...readRowsBlock(DEFAULT_ROWS_BLOCK), on: true, at: 'top-right', free: { x: 0.7, y: 0.2 }, align: 'right', box: { on: true, colour: '#102030', opacity: 0.5, padding: 0.6, radius: 0.3 } },
    watermark: { kind: 'signature', text: 'Dave', text2: 'example.org', tile: true, size: 0.1, opacity: 0.6, at: 'top-left' },
    border: { kind: 'black', width: 4 },
  });
  const into = cleanFinish({ ...DEFAULT_FINISH, border: { kind: 'warmWhite', width: 6 } });
  const pasted = pasteOverlay(into, copyOverlay(from));
  assert.deepEqual(pasted.overlay, from.overlay);
  assert.deepEqual(pasted.watermark, from.watermark);
  assert.equal(pasted.watermark.tile, true);
  assert.equal(pasted.watermark.text2, 'example.org');
  assert.deepEqual(pasted.border, into.border);
  // Places are fractions of the photo: the same place on a square and a Story.
  assert.deepEqual(pasted.overlay.free, { x: 0.7, y: 0.2 });
});

test('a paste onto one shape changes only that shape of that photo', () => {
  let doc = addShape(newShareDoc(), 'a', 'ig45', undefined, false);
  doc = applyFinish(doc, 'a', 'frame', 'all-shapes', (f) => ({ ...f, border: { kind: 'black', width: 3 } }));
  const clip = copyOverlay(cleanFinish({ ...DEFAULT_FINISH, watermark: { kind: 'kite', text: '', size: 0.08, opacity: 0.9, at: 'centre' } }));
  const shapes = photoShare(doc, 'a').shapes.map((s) => s.id);
  const next = changeShapeFinish(doc, 'a', shapes[1], (f) => pasteOverlay(f, clip));
  assert.equal(finishOf(photoShare(next, 'a'), shapes[1]).watermark.kind, 'kite');
  assert.equal(finishOf(photoShare(next, 'a'), shapes[1]).border.kind, 'black');
  assert.equal(finishOf(photoShare(next, 'a'), shapes[0]).watermark.kind, 'none');
  assert.equal(next.photos.b, undefined);
  assert.equal(changeShapeFinish(doc, 'a', 'no-such-shape', (f) => f), doc);
});

test('over-typing: a changed line becomes the typed words (they win over the details); an unchanged line keeps its fields', () => {
  const block = { ...readRowsBlock(DEFAULT_ROWS_BLOCK), on: true };
  const lines = shownLines(block, facts);
  assert.deepEqual(lines, ['Red kite', 'Nikon Z8', '1/2000 s · f/5.6 · ISO 400']);
  const next = overtypeRows(block, facts, ['Red kite over the valley', lines[1], lines[2]].join('\n'));
  assert.equal(next.rows[0].text, 'Red kite over the valley');
  assert.equal(next.rows[1].text, block.rows[1].text, 'unchanged line keeps {Camera} · {Lens}');
  assert.equal(next.rows[2].text, block.rows[2].text);
  assert.deepEqual(shownLines(next, facts), ['Red kite over the valley', 'Nikon Z8', '1/2000 s · f/5.6 · ISO 400']);
});

test('over-typing: an emptied line hides its row (kept, can be shown again); extra lines add rows; the text turns on', () => {
  const block = readRowsBlock(DEFAULT_ROWS_BLOCK); // off until turned on
  const next = overtypeRows({ ...block, on: false }, facts, 'Red kite\n\n1/2000 s · f/5.6 · ISO 400\n© Dave 2026');
  assert.equal(next.on, true);
  assert.equal(next.rows.find((r) => r.id === 'row-2')?.shown, false);
  assert.equal(next.rows.length, block.rows.length + 1);
  assert.equal(next.rows[next.rows.length - 1].text, '© Dave 2026');
  assert.deepEqual(shownLines(next, facts), ['Red kite', '1/2000 s · f/5.6 · ISO 400', '© Dave 2026']);
});

test('over-typing with no text yet: the typed words become the rows', () => {
  const next = overtypeRows({ ...readRowsBlock(DEFAULT_ROWS_BLOCK), rows: [] }, {}, 'Morning flight\nWales');
  assert.deepEqual(next.rows.map((r) => [r.text, r.style]), [['Morning flight', 'title'], ['Wales', 'normal']]);
});
