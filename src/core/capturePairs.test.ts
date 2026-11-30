import assert from 'node:assert/strict';
import test from 'node:test';
import { pairCaptures } from './capturePairs';

test('a RAW and a JPEG with the same name in the same folder are one shot: the JPEG points at its RAW', () => {
  const pairs = pairCaptures([
    { id: 'r1', name: 'DSC_0001.NEF', folder: 'D:/card', takenAt: 1000 },
    { id: 'j1', name: 'DSC_0001.JPG', folder: 'D:/card', takenAt: 1000 },
    { id: 'r2', name: 'DSC_0002.NEF', folder: 'D:/card' },
    { id: 'j3', name: 'DSC_0003.jpg', folder: 'D:/card' },
  ]);
  assert.deepEqual([...pairs], [['j1', 'r1']]);
});

test('names are matched without case or extension case, and only within one folder', () => {
  const pairs = pairCaptures([
    { id: 'r', name: '_dsc0001.nef', folder: 'E:\\Card\\Day1' },
    { id: 'j', name: '_DSC0001.JPEG', folder: 'e:/card/day1/' },
    { id: 'other', name: '_DSC0001.JPG', folder: 'E:/Card/Elsewhere' },
  ]);
  assert.equal(pairs.get('j'), 'r');
  assert.equal(pairs.has('other'), false);
});

test('anything ambiguous stays as separate photos: two JPEGs, times far apart, or only a JPEG', () => {
  assert.equal(pairCaptures([
    { id: 'r', name: 'A.NEF' }, { id: 'j1', name: 'A.JPG' }, { id: 'j2', name: 'A.jpeg' },
  ]).size, 0, 'two JPEGs for one RAW');
  assert.equal(pairCaptures([
    { id: 'r', name: 'B.NEF', takenAt: 0 }, { id: 'j', name: 'B.JPG', takenAt: 5000 },
  ]).size, 0, 'recorded five seconds apart: not the same shot');
  assert.equal(pairCaptures([{ id: 'r', name: 'C.NEF', takenAt: 0 }, { id: 'j', name: 'C.JPG', takenAt: 1500 }]).size, 1, 'within two seconds');
  assert.equal(pairCaptures([{ id: 'j', name: 'D.JPG' }, { id: 'p', name: 'D.PNG' }]).size, 0);
  assert.equal(pairCaptures([]).size, 0);
});
