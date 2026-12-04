/**
 * V3 shows species in the reader's language by reusing V2's translated names (public/models/species-names, read through
 * src/providers/speciesNames.ts), never only the English name and never a guessed translation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { V3Photo } from '../contract';
import { buildSpeciesNameIndex } from '../../core/speciesNames';
import { speciesNameTable, type FamiliesFile, type IndexFile, type LanguageFile } from '../../providers/speciesNames';
import { SPECIES_SURE_SHARE } from '../../core/subjectKinds';
import { groupName } from './chooseGroups';
import { hasSpeciesGuess, pluralSpecies, speciesWord } from './subjectWords';
import { subjectLine } from './Tile';
import type { ShootGroup } from '../../core/shootGroups';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'models', 'species-names');
const read = <T>(name: string): T => JSON.parse(readFileSync(join(dir, name), 'utf8')) as T;
const all = read<IndexFile>('index.json');
const families = read<FamiliesFile>('families.json');
/** The same index the app builds for a language (one table from the shipped files). */
const namesFor = (language: string) => buildSpeciesNameIndex(language, [speciesNameTable(language, all, read<LanguageFile>(`${language}.json`), families)]);

const puffin = (share: number): Pick<V3Photo, 'found'> => ({
  found: { kind: 'bird', labels: ['seabird'], species: { common: 'Atlantic Puffin', scientific: 'Fratercula arctica', share }, subject: null } as unknown as V3Photo['found'],
});

test('a German reader sees the German species name on the tile, from V2\'s tables', () => {
  const de = namesFor('de');
  assert.equal(subjectLine(puffin(0.95), de), 'Papageitaucher');
  assert.equal(speciesWord('Atlantic Puffin', de), 'Papageitaucher');
});

test('a French reader sees a confident species, not a tentative name in Choose', () => {
  const fr = namesFor('fr');
  assert.equal(subjectLine(puffin(0.95), fr), 'Macareux moine');
  assert.notEqual(subjectLine(puffin(SPECIES_SURE_SHARE - 0.2), fr), 'Macareux moine');
});

test('the scientific name is the surer key when the pack spells the English name differently', () => {
  const de = namesFor('de');
  assert.equal(speciesWord('Puffin (Atlantic)', de, 'Fratercula arctica'), 'Papageitaucher');
  assert.equal(speciesWord('Puffin (Atlantic)', de), 'Puffin (Atlantic)', 'unknown to every table: shown as stored');
});

test('no local name: the scientific name, never a guessed translation; names not loaded yet: as stored', () => {
  const index = buildSpeciesNameIndex('de', [{ source: 't', attribution: 't', language: 'de', names: [['Lagopus scotica', 'Red Grouse', null]] }]);
  assert.equal(speciesWord('Red Grouse', index), 'Lagopus scotica');
  assert.equal(speciesWord('Atlantic Puffin', undefined), 'Atlantic Puffin');
  assert.equal(subjectLine(puffin(0.95), undefined), 'Atlantic Puffin');
});

test('a species group is named in the reader\'s language (English keeps the plural)', () => {
  const group = { id: 'g', photoIds: ['a'], defaultKey: 'groupKind', index: 1, kindName: { form: 'species', kind: 'bird', species: 'Atlantic Puffin' } } as unknown as ShootGroup;
  const de = namesFor('de');
  assert.equal(groupName(group, {}, (name) => pluralSpecies(name, de, 'de')), 'Papageitaucher');
  assert.equal(groupName(group, {}, (name) => pluralSpecies(name, undefined, 'en-GB')), 'Atlantic Puffins');
});

test('names load only when a species is named', () => {
  assert.equal(hasSpeciesGuess(puffin(0.9) as V3Photo), true);
  assert.equal(hasSpeciesGuess({ found: { species: null } } as unknown as V3Photo), false);
  assert.equal(hasSpeciesGuess({ found: { species: 'unknown' } } as unknown as V3Photo), false);
  assert.equal(hasSpeciesGuess({} as V3Photo), false);
});

test('a tile shows a known name only: a model\'s marked as a suggestion, unnamed below the sure share, never the bare kind', async () => {
  const { tileSubject } = await import('./Tile');
  const sure = tileSubject(puffin(0.95), undefined);
  assert.equal(sure?.name, 'Atlantic Puffin');
  assert.equal(sure?.mark, 'suggested', 'a model\'s name is a suggestion even at 0.95');
  assert.match(sure?.title ?? '', /Atlantic Puffin/);
  assert.equal(tileSubject(puffin(SPECIES_SURE_SHARE - 0.2), undefined), null);
  const typed = { found: puffin(0.95).found, subjectName: { name: 'Puffin on the cliff', sure: true, source: 'person' } } as unknown as V3Photo;
  assert.deepEqual(tileSubject(typed, undefined), { name: 'Puffin on the cliff', mark: null, title: 'Puffin on the cliff' }, 'the person\'s own name is plain');
  const kindOnly = { found: { kind: 'bird', labels: ['waterbird'], species: null, subject: null } } as unknown as V3Photo;
  assert.equal(tileSubject(kindOnly, undefined), null, 'no name: nothing, not "Birds" on every tile');
  assert.equal(tileSubject({ found: undefined }, undefined), null);
});

test('a mixed group uses the broad kind even when its named photos agree', async () => {
  const { groupWords } = await import('./subjectWords');
  const group = { id: 'g', photoIds: ['a'], defaultKey: 'groupKind', index: 1, kindName: { form: 'named', kind: 'bird', species: 'White-throated Dipper', named: 38, count: 102 } } as unknown as ShootGroup;
  assert.equal(groupName(group, groupWords(), (name) => pluralSpecies(name, undefined, 'en-GB')), 'Birds');
});

test('the Subjects chip requires a confident species on every photo', async () => {
  const { groupWords } = await import('./subjectWords');
  const { subjectChipWords } = await import('./chooseGroups');
  const words = groupWords();
  let id = 0;
  const bird = (name: string | null, sure = true) => ({ id: String(++id), groupId: 'burst', found: { kind: 'bird', labels: ['waterbird'], species: null, subject: null },
    subjectName: name ? { name, sure, source: 'model' } : null }) as unknown as V3Photo;
  const en = (name: string) => pluralSpecies(name, undefined, 'en-GB');
  assert.deepEqual(subjectChipWords('bird', [bird('White-throated Dipper'), bird(null), bird('White-throated Dipper')], words, en),
    { label: 'Birds', count: 3 });
  assert.deepEqual(subjectChipWords('bird', [bird('White-throated Dipper'), bird('White-throated Dipper')], words, en), { label: 'White-throated Dippers', count: 2 });
  assert.deepEqual(subjectChipWords('bird', [bird('White-throated Dipper', false), bird(null)], words, en), { label: 'Birds', count: 2 }, 'a "may be" never names it');
  assert.deepEqual(subjectChipWords('bird', [bird('White-throated Dipper'), bird('Grey Wagtail')], words, en), { label: 'Birds', count: 2 });
  const oddFrame = { ...bird(null), found: { kind: 'insect', labels: ['insect'], species: null, subject: null } } as unknown as V3Photo;
  const burst = [bird('White-throated Dipper'), bird('White-throated Dipper'), oddFrame];
  assert.deepEqual(subjectChipWords('bird', burst, words, en), { label: 'Birds', count: 3 }, 'burst context changes the broad kind, never supplies a species');
  assert.equal(subjectChipWords('insect', burst, words, en).count, 0);
});
