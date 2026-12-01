import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editStageRgb16 } from './master16';
import { STAGE_CASES, edit, pickRows, syntheticRgb16 } from './editStageFixture';
import { stageIsIdentity, stageRecipe } from './editStageRecipe';

// The Rust stage's parity fixtures (crates/kestrel-edit/tests/fixtures) must still be what today's TypeScript stage gives.
// If this fails after a deliberate change to the stage, run `node --import tsx scripts/edit-stage-parity.ts fixtures` and
// then `cargo test` in crates/kestrel-edit, so the Rust stage is checked against the new behaviour.
const FIXTURES = new URL('../../crates/kestrel-edit/tests/fixtures/', import.meta.url);

for (const c of STAGE_CASES) {
  // The 560 x 540 case takes about 15 s on one thread; the Rust test checks it against its stored rows.
  if (c.width * c.height > 100_000) continue;
  test(`edit-stage fixture '${c.name}' is today's TypeScript stage`, () => {
    const meta = JSON.parse(readFileSync(new URL(`${c.name}.json`, FIXTURES), 'utf8'));
    assert.deepEqual(meta.recipe, JSON.parse(JSON.stringify(stageRecipe(c.edit, c.lensCentre))));
    assert.deepEqual([meta.width, meta.height, meta.seed, meta.rows], [c.width, c.height, c.seed, c.rows ?? null]);
    const image = syntheticRgb16(c.width, c.height, c.seed);
    editStageRgb16(image, c.edit, c.lensCentre);
    const stored = readFileSync(new URL(`${c.name}.bin`, FIXTURES));
    const rows = pickRows(image, c.rows);
    assert.equal(stored.length, rows.length * 2);
    for (let i = 0; i < rows.length; i++) if (stored.readUInt16LE(i * 2) !== rows[i]) assert.fail(`${c.name}: sample ${i} is ${rows[i]}, fixture has ${stored.readUInt16LE(i * 2)}`);
  });
}

test('stageRecipe resolves the strengths the TypeScript stage uses', () => {
  const recipe = stageRecipe(edit({ denoiseOwn: 1, exposure: 1, denoise: 1.5, denoiseLuminance: 0.6, heal: [] }), { x: 0.4, y: 0.5 });
  assert.equal(recipe.chroma, 0.75);
  assert.equal(recipe.chromaRadius, 2);
  assert.equal(recipe.luma, 0.3);
  assert.ok(recipe.own > 0.5 && recipe.own <= 1, 'an exposure lift raises the own denoise');
  assert.deepEqual(recipe.lensCentre, { x: 0.4, y: 0.5 });
  assert.equal(recipe.heal, undefined, 'no spots, no heal');
  assert.equal(stageIsIdentity(stageRecipe(edit({ exposure: 0.5, contrast: 0.2 }))), true);
  assert.equal(stageIsIdentity(stageRecipe(edit({ defringe: { purple: 0.5, green: 0 } }))), false);
});
