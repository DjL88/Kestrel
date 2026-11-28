import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU_MARGIN, placeMenu } from './menuPlacement.ts';

const window = { width: 1280, height: 800 };

test('a menu that fits opens below and to the right of the point', () => {
  assert.deepEqual(placeMenu({ x: 100, y: 100 }, { width: 224, height: 300 }, window), { left: 100, top: 100 });
});

test('a menu near the bottom opens above the point instead of off the page (the filmstrip case)', () => {
  // Right-click on a filmstrip tile at y=530: a 436 px menu went down to 966 in an 800 px window.
  const place = placeMenu({ x: 473, y: 530 }, { width: 224, height: 436.5 }, window);
  assert.equal(place.top, Math.round(530 - 436.5));
  assert.ok(place.top + 436.5 <= window.height - MENU_MARGIN + 1);
});

test('a menu near the right edge opens to the left of the point', () => {
  assert.deepEqual(placeMenu({ x: 1200, y: 100 }, { width: 224, height: 100 }, window), { left: 976, top: 100 });
});

test('a menu never goes past any edge, even when it is bigger than the space on both sides', () => {
  const tall = placeMenu({ x: 600, y: 400 }, { width: 224, height: 790 }, window);
  assert.equal(tall.top, MENU_MARGIN);
  const corner = placeMenu({ x: 2, y: 2 }, { width: 224, height: 100 }, window);
  assert.deepEqual(corner, { left: 2 < MENU_MARGIN ? MENU_MARGIN : 2, top: MENU_MARGIN });
  const phone = placeMenu({ x: 380, y: 830 }, { width: 224, height: 256 }, { width: 390, height: 844 });
  assert.ok(phone.left >= MENU_MARGIN && phone.left + 224 <= 390 - MENU_MARGIN + 1);
  assert.ok(phone.top >= MENU_MARGIN && phone.top + 256 <= 844 - MENU_MARGIN + 1);
});
