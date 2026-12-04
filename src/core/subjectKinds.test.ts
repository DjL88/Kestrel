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

test('a whole-frame label the subject finder contradicts becomes unknown; an aircraft label still beats a "bird" box', async () => {
  const { labelsTheSubjectAllows } = await import('./subjectKinds');
  const bird = { label: 'bird', source: 'detector' as const };
  const none = { label: null, source: 'focus-point' as const };
  const one = (label: string) => [{ label, score: 0.08 }];
  // The owner's dipper and kingfisher frames (1 Dec): the finder boxed a bird; the frame read as the river, the sky, a
  // branch, a person or a car. Those describe the background (or are wrong), not the subject: unknown, never shown.
  for (const label of ['landscape', 'seascape', 'sky', 'building', 'plant', 'flower', 'person', 'vehicle']) {
    assert.deepEqual(labelsTheSubjectAllows(one(label), bird, true), [], label);
  }
  // A distant aircraft is often boxed as a bird; the labels' aircraft wins (as livingSubjectFrom has it).
  assert.deepEqual(labelsTheSubjectAllows(one('aircraft'), bird, true), one('aircraft'));
  assert.deepEqual(labelsTheSubjectAllows(one('waterbird'), bird, true), one('waterbird'));
  // The finder looked and found no one and no car: a person or a car is not claimed (a camera read as "Vehicle").
  assert.deepEqual(labelsTheSubjectAllows(one('person'), none, true), []);
  assert.deepEqual(labelsTheSubjectAllows(one('vehicle'), none, true), []);
  assert.deepEqual(labelsTheSubjectAllows(one('landscape'), none, true), one('landscape'), 'a landscape with no subject stays a landscape');
  assert.deepEqual(labelsTheSubjectAllows(one('aircraft'), none, true), one('aircraft'), 'a speck of an aircraft the finder missed');
  // No finder on this device (switched off, not installed): the labels stand alone, as before.
  assert.deepEqual(labelsTheSubjectAllows(one('person'), none, false), one('person'));
  assert.deepEqual(labelsTheSubjectAllows(one('plant'), null, false), one('plant'));
  assert.deepEqual(labelsTheSubjectAllows([], bird, true), []);
  assert.equal(labelsTheSubjectAllows(null, bird, true), null);
});

test('owner, 3 Dec 2026: a boxed bird is not a boat, and is a bird when the labels nearly agree', async () => {
  const { labelsTheSubjectAllows, kindOfLabels } = await import('./subjectKinds');
  const bird = { label: 'bird', source: 'detector' as const };
  const none = { label: null, source: 'focus-point' as const };
  // The finder sees boats well: a bird it boxed on the water is not a boat.
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'boat', score: 0.09 }, { label: 'waterbird', score: 0.088 }], bird, true), []);
  // A boat nobody boxed as a bird stays a boat.
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'boat', score: 0.09 }], none, true), [{ label: 'boat', score: 0.09 }]);
  // Aircraft first, a bird label near-tied, the finder boxed a bird: the bird leads (and so the species can run).
  const tied = labelsTheSubjectAllows([{ label: 'aircraft', score: 0.081 }, { label: 'sky', score: 0.08 }, { label: 'raptor', score: 0.079 }], bird, true);
  assert.deepEqual(tied?.map((l) => l.label), ['raptor', 'aircraft', 'sky']);
  assert.equal(kindOfLabels(tied), 'bird');
  // A plant near-tied is the setting, not the subject: it never leads.
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'aircraft', score: 0.09 }, { label: 'plant', score: 0.089 }], bird, true)?.map((l) => l.label), ['aircraft', 'plant']);
  // A distant aircraft boxed as a bird, with no living label: still an aircraft.
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'aircraft', score: 0.09 }, { label: 'sky', score: 0.088 }], bird, true)?.map((l) => l.label), ['aircraft', 'sky']);
  // No bird box: an aircraft label stands, even with a bird label behind it.
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'aircraft', score: 0.09 }, { label: 'bird', score: 0.089 }], none, true)?.map((l) => l.label), ['aircraft', 'bird']);
});

test('owner, 4 Dec 2026: plants and landscapes fold into Scene unless the plant label is clear', async () => {
  const { PLANT_CLEAR_COSINE } = await import('./subjectKinds');
  assert.equal(kindOfLabels([{ label: 'landscape', score: 0.3 }]), 'scene', 'a landscape is a scene');
  assert.equal(kindOfLabels([{ label: 'plant', score: 0.08 }, { label: 'bird', score: 0.075 }]), 'scene', 'a weak plant is the setting');
  assert.equal(kindOfLabels([{ label: 'plant' }]), 'scene', 'no score: not clear');
  assert.equal(kindOfLabels([{ label: 'flower', score: PLANT_CLEAR_COSINE + 0.03 }, { label: 'plant', score: PLANT_CLEAR_COSINE }]), 'flower');
  assert.equal(kindOfLabels([{ label: 'flower', score: PLANT_CLEAR_COSINE + 0.01 }, { label: 'plant', score: PLANT_CLEAR_COSINE }]), 'scene', 'no clear lead');
});

test('owner, 4 Dec 2026: a boxed bird is never an insect or a butterfly', async () => {
  const { labelsTheSubjectAllows } = await import('./subjectKinds');
  const bird = { label: 'bird', source: 'detector' as const };
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'insect', score: 0.08 }, { label: 'songbird', score: 0.079 }], bird, true)?.map((l) => l.label), ['songbird', 'insect']);
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'butterfly', score: 0.08 }], bird, true), [], 'no bird label: unknown, not a butterfly');
  const none = { label: null, source: 'focus-point' as const };
  assert.deepEqual(labelsTheSubjectAllows([{ label: 'butterfly', score: 0.08 }], none, true)?.map((l) => l.label), ['butterfly']);
});

test('owner, 4 Dec 2026: an insect frame in a burst of birds is a bird; nothing else is guessed', async () => {
  const { settledKinds } = await import('./subjectKinds');
  const run = [
    { id: 'a', groupId: 'g', kind: 'bird' as const }, { id: 'b', groupId: 'g', kind: 'bird' as const },
    { id: 'c', groupId: 'g', kind: 'insect' as const }, { id: 'd', groupId: 'g', kind: null },
    { id: 'e', groupId: 'h', kind: 'butterfly' as const }, { id: 'f', groupId: 'h', kind: 'butterfly' as const }, { id: 'i', groupId: 'h', kind: 'bird' as const },
  ];
  const out = settledKinds(run);
  assert.equal(out.get('c'), 'bird');
  assert.equal(out.get('d'), null, 'no kind stays unknown');
  assert.equal(out.get('e'), 'butterfly', 'no clear bird majority: unchanged');
  assert.equal(settledKinds([{ id: 'x', groupId: 'k', kind: 'insect' }, { id: 'y', groupId: 'k', kind: 'bird' }]).get('x'), 'insect', 'too small a run');
});
