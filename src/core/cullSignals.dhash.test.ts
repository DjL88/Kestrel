import test from 'node:test';
import assert from 'node:assert/strict';
import { dhashDistance } from './cullSignals';

/** The original parseInt-based distance: the table lookup must give exactly the same answers. */
function reference(a: string, b: string): number {
  const POPCOUNT4 = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 16 || b.length !== 16) return 64;
  let distance = 0;
  for (let i = 0; i < 16; i += 1) {
    const x = parseInt(a[i], 16), y = parseInt(b[i], 16);
    if (Number.isNaN(x) || Number.isNaN(y)) return 64;
    distance += POPCOUNT4[x ^ y];
  }
  return distance;
}

test('dhashDistance gives the same distances as the parseInt version', () => {
  let seed = 12345;
  const random = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
  const digits = '0123456789abcdefABCDEF';
  const hash = () => Array.from({ length: 16 }, () => digits[Math.floor(random() * digits.length)]).join('');
  for (let i = 0; i < 2000; i += 1) {
    const a = hash(), b = hash();
    assert.equal(dhashDistance(a, b), reference(a, b));
  }
  const odd = ['', 'zzzzzzzzzzzzzzzz', '000000000000000g', '00000000000000 0', '0000000000000000', 'ffffffffffffffff', 'FFFFFFFFFFFFFFFF', '000000000000000é', '00000000000000000'];
  for (const a of odd) for (const b of odd) assert.equal(dhashDistance(a, b), reference(a, b), `${a} vs ${b}`);
  assert.equal(dhashDistance('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(dhashDistance(undefined as unknown as string, '0000000000000000'), 64);
});
