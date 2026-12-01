import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  kindCounts, kindGroupName, kindOfLabels, pluralEn, speciesShown, SPECIES_SURE_SHARE,
} from './subjectKinds';
import { SIGLIP2_LABELS } from './subjectLabels';

test('every SigLIP 2 label and label group has a kind, and every bird label is a bird', () => {
  for (const label of SIGLIP2_LABELS) {
    assert.ok(kindOfLabels([{ label: label.id }]), `label ${label.id} has a kind`);
    assert.ok(kindOfLabels([{ label: label.group }]), `group ${label.group} has a kind`);
    if (label.group === 'bird') assert.equal(kindOfLabels([{ label: label.id }]), 'bird');
  }
  assert.equal(kindOfLabels([]), null, 'no label: no kind');
  assert.equal(kindOfLabels(null), null);
  assert.equal(kindOfLabels([{ label: 'something-new' }]), null, 'an unknown label is never guessed into a kind');
  assert.equal(kindOfLabels([{ label: 'aircraft', score: 0.2 }, { label: 'bird', score: 0.1 }]), 'aircraft', 'the best label decides');
});

test('a species is plain only when sure, "may be" below, nothing when unknown or not a living subject', () => {
  const puffin = { common: 'Atlantic Puffin', scientific: 'Fratercula arctica' };
  assert.deepEqual(speciesShown({ ...puffin, share: SPECIES_SURE_SHARE }, 'bird'), { name: 'Atlantic Puffin', sure: true });
  assert.deepEqual(speciesShown({ ...puffin, share: 0.7 }, 'bird'), { name: 'Atlantic Puffin', sure: false });
  assert.equal(speciesShown('unknown', 'bird'), null);
  assert.equal(speciesShown(null), null);
  assert.equal(speciesShown({ ...puffin, share: 0.99 }, 'aircraft'), null, 'never a species on an aircraft');
  assert.equal(speciesShown({ common: '  ', scientific: 'x', share: 0.99 }, 'bird'), null);
});

test('kind groups: one sure species names the group, several give a count, a "may be" never names it', () => {
  assert.deepEqual(kindGroupName('bird', ['Atlantic Puffin', 'Atlantic Puffin']), { form: 'species', kind: 'bird', species: 'Atlantic Puffin' });
  // Owner's dippers (1 Dec): 38 of 102 named, all the same, the rest unnamed. The group says the name and how many carry it;
  // the unnamed photos are never claimed. One sure name that disagrees still gives the count of kinds.
  assert.deepEqual(kindGroupName('bird', ['Atlantic Puffin', null, 'Atlantic Puffin']), { form: 'named', kind: 'bird', species: 'Atlantic Puffin', named: 2, count: 3 });
  assert.deepEqual(kindGroupName('bird', ['Atlantic Puffin', null, 'Razorbill']), { form: 'kinds', kind: 'bird', count: 2 });
  assert.deepEqual(kindGroupName('bird', ['Atlantic Puffin', 'Northern Gannet', 'Razorbill']), { form: 'kinds', kind: 'bird', count: 3 });
  assert.deepEqual(kindGroupName('bird', [null, undefined]), { form: 'kind', kind: 'bird' });
  assert.deepEqual(kindGroupName('aircraft', ['Atlantic Puffin']), { form: 'kind', kind: 'aircraft' });
});

test('English plurals for group names are conservative', () => {
  assert.equal(pluralEn('Atlantic Puffin'), 'Atlantic Puffins');
  assert.equal(pluralEn('Greylag Goose'), 'Greylag Geese');
  assert.equal(pluralEn('Red Grouse'), 'Red Grouse');
  assert.equal(pluralEn('Barn Owl'), 'Barn Owls');
  assert.equal(pluralEn('Common Redpoll'), 'Common Redpolls');
  assert.equal(pluralEn('Blue Tit'), 'Blue Tits');
  assert.equal(pluralEn('Wren'), 'Wrens');
  assert.equal(pluralEn('Grey Wagtail'), 'Grey Wagtails');
  assert.equal(pluralEn('Finch'), 'Finches');
  assert.equal(pluralEn('Canary'), 'Canaries');
  assert.equal(pluralEn('Jay'), 'Jays');
});

test('chips count kinds, biggest first, unknown left out', () => {
  assert.deepEqual(kindCounts(['bird', null, 'aircraft', 'bird', undefined, 'aircraft', 'bird', 'sky']), [
    { kind: 'bird', count: 3 }, { kind: 'aircraft', count: 2 }, { kind: 'sky', count: 1 },
  ]);
  assert.deepEqual(kindCounts([null]), []);
});
