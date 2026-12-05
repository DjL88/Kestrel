import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCollection, addKeywords, cleanKeyword, collectionCounts, hasKeyword, keywordsForXmp, matchesTagQuery, parseKeywords,
  removeCollection, removeKeywords, sanitiseKeywords, splitTagQuery, keywordCounts, matchesTagFilter } from './keywordsCollections';

test('keywords are tidied paths; the first spelling is kept and duplicates ignored', () => {
  assert.equal(cleanKeyword('birds>  kingfisher '), 'birds > kingfisher');
  assert.equal(cleanKeyword(' > '), null);
  assert.deepEqual(parseKeywords('Birds > Kingfisher, birds>kingfisher; Coast'), ['Birds > Kingfisher', 'Coast']);
  assert.deepEqual(addKeywords(['Coast'], ['coast', 'River']), ['Coast', 'River']);
  assert.deepEqual(removeKeywords(['Coast', 'River'], ['coast']), ['River']);
  assert.deepEqual(sanitiseKeywords(['A', 3, null, 'a']), ['A']);
});

test('a parent keyword finds its children, never a sibling that merely starts the same', () => {
  const list = ['Birds > Kingfisher'];
  assert.equal(hasKeyword(list, 'birds'), true);
  assert.equal(hasKeyword(list, 'Birds > Kingfisher'), true);
  assert.equal(hasKeyword(['Birdsong'], 'Birds'), false);
});

test('a sidecar gets each leaf and its parents once', () => {
  assert.deepEqual(keywordsForXmp(['Birds > Kingfisher', 'Birds > Heron', 'Coast']), ['Kingfisher', 'Birds', 'Heron', 'Coast']);
});

test('collections: add, remove, count; queries pick out keyword and collection parts', () => {
  assert.deepEqual(addCollection(['Trip'], 'trip'), ['Trip']);
  assert.deepEqual(removeCollection(['Trip', 'Best'], 'TRIP'), ['Best']);
  assert.deepEqual(collectionCounts([{ collections: ['Trip'] }, { collections: ['trip', 'Best'] }, {}]),
    [{ name: 'Best', count: 1 }, { name: 'Trip', count: 2 }]);
  const parts = splitTagQuery('z 8 keyword:Birds in:"Trip 2026"');
  assert.deepEqual(parts, { keywords: ['Birds'], collections: ['Trip 2026'], rest: 'z 8' });
  assert.equal(matchesTagQuery({ keywords: ['Birds > Kingfisher'], collections: ['trip 2026'] }, parts), true);
  assert.equal(matchesTagQuery({ keywords: ['Birds > Kingfisher'] }, parts), false);
});

test('keyword counts group children under their top keyword; tag filter values pick photos', () => {
  const photos = [{ keywords: ['Birds > Kingfisher', 'Birds > Heron'], collections: ['Trip'] }, { keywords: ['birds'] }, { keywords: ['Coast'] }];
  assert.deepEqual(keywordCounts(photos), [{ name: 'Birds', count: 2 }, { name: 'Coast', count: 1 }]);
  assert.equal(matchesTagFilter(photos[0], 'k:Birds'), true);
  assert.equal(matchesTagFilter(photos[2], 'k:Birds'), false);
  assert.equal(matchesTagFilter(photos[0], 'c:trip'), true);
  assert.equal(matchesTagFilter(photos[1], 'c:Trip'), false);
  assert.equal(matchesTagFilter(photos[1], ''), true);
});
