import assert from 'node:assert/strict';
import test from 'node:test';
import { UK_SPECIES_NAMES, ukSpeciesName } from './ukSpeciesNames';

test('UK names replace list names only where Britain uses another name', () => {
  assert.equal(ukSpeciesName('Zootoca vivipara', 'Viviparous Lizard'), 'Common lizard');
  assert.equal(ukSpeciesName('Branta bernicla', 'Brant Goose'), 'Brent goose');
  assert.equal(ukSpeciesName('Cinclus cinclus', 'White-throated dipper'), 'White-throated dipper');
  // Never a subspecies the model cannot tell apart.
  assert.equal(ukSpeciesName('Cygnus columbianus', 'Tundra Swan'), 'Tundra Swan');
  for (const [scientific, name] of Object.entries(UK_SPECIES_NAMES)) {
    assert.match(scientific, /^[A-Z][a-z]+ [a-z]+$/, 'a full binomial');
    assert.match(name, /^[A-Z][a-z' -]+$/, 'sentence case');
  }
});
