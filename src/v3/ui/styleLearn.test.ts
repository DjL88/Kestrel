import assert from 'node:assert/strict';
import test from 'node:test';
import { applyResult, catalogueByStem, pairId, pairLibrary, readSamplesFile, runCalibration } from './styleLearn';
import { cropResize, noisy, rendered, syntheticScene } from '../../core/styleCalibration.fixtures';
import { pairSamples } from '../../core/styleAlign';
import { EMPTY_STYLE, leaningFor, priorPhotos } from '../../core/editStyle';
import { STYLE_SAMPLES_SCHEMA } from '../../core/styleCalibration';
import { newJob, endJob } from '../engine/jobs';
import { contractJobs } from './jobs';
import type { V3Snapshot } from '../contract';
import { editorOf } from './styleLearnSteps';

const f = (path: string) => ({ file: path, path });

test('pairs RAWs with finished JPEGs by folder and name first, then by capture time when exactly one matches', () => {
  const files = [f('Trip/DSC_0001.NEF'), f('Trip/dsc_0001.jpg'), f('Trip/DSC_0002.NEF'), f('Exports/Final-2.jpg'), f('Trip/DSC_0003.NEF'), f('Exports/a.jpg'), f('Exports/b.jpg'), f('Trip/notes.txt')];
  const facts = new Map([
    ['Trip/DSC_0002.NEF', { model: 'NIKON Z 8', time: 't1', subSec: '42' }],
    ['Exports/Final-2.jpg', { model: 'NIKON Z 8', time: 't1', subSec: '42' }],
    ['Trip/DSC_0003.NEF', { model: 'NIKON Z 8', time: 't2', subSec: '10' }],
    ['Exports/a.jpg', { model: 'NIKON Z 8', time: 't2', subSec: '10' }],
    ['Exports/b.jpg', { model: 'NIKON Z 8', time: 't2', subSec: '10' }],
  ]);
  const found = pairLibrary(files, facts);
  assert.deepEqual(found.pairs.map((p) => [p.raw.path, p.final.path, p.by]), [
    ['Trip/DSC_0001.NEF', 'Trip/dsc_0001.jpg', 'same-folder'],
    ['Trip/DSC_0002.NEF', 'Exports/Final-2.jpg', 'capture-time'],
  ]);
  assert.deepEqual(found.unpaired.map((p) => p.path), ['Trip/DSC_0003.NEF'], 'two JPEGs at the same instant: never guessed');
  assert.equal(found.rawCount, 3);
});

test('pair ids are opaque hashes, the same as the desktop tool makes', () => {
  assert.match(pairId('Trip/A.NEF', 'Trip/A.jpg', 123), /^[0-9a-f]{8}$/);
  assert.equal(pairId('Trip/A.NEF', 'Trip/A.jpg', 123), pairId('trip/a.nef', 'TRIP/A.JPG', 123));
});

test('a finished JPEG names its editor; the camera\'s own JPEG is not an edit', () => {
  assert.equal(editorOf('Adobe Photoshop Lightroom Classic 14.0 (Windows)', true), 'lightroom');
  assert.equal(editorOf('Ver.02.00', true), null);
  assert.equal(editorOf(undefined, true), null);
  assert.equal(editorOf(undefined, false), 'other');
});

const scene = syntheticScene(480, 320, 4);
const meta = (id: string) => ({ id, camera: { make: 'NIKON CORPORATION', model: 'NIKON Z 8' }, iso: 400, editor: 'lightroom', pairedBy: 'same-folder' as const });

test('the run fits each pair, counts what is left out, stops when asked, and seeds the personal style on Apply', async () => {
  const recipe = { exposure: 0.9, warmth: 0.1, colour: 0 };
  const steps = [
    ...Array.from({ length: 12 }, (_, i) => ({ samples: pairSamples(scene, noisy(cropResize(rendered(scene, recipe), { x: 0, y: 0, w: 1, h: 1 }, 480), 1.5, i + 1), meta(`a${i}aaaaa`)), auto: { exposure: 0.6 } })),
    { reason: 'camera-original' as const },
    { samples: pairSamples(scene, rendered(scene, { exposure: 0, warmth: 0, colour: -2 }), meta('bbbbbbbb')), auto: null },
  ];
  const reports: number[] = [];
  const result = await runCalibration(steps.length, async (i) => steps[i], (done) => reports.push(done), new AbortController().signal);
  assert.equal(reports.at(-1), steps.length);
  assert.equal(result.calibration.pairsUsed, 12);
  assert.deepEqual(result.leftOut, { 'camera-original': 1, 'black-and-white': 1 });
  const camera = result.calibration.cameras[0];
  assert.equal(camera.camera, 'Nikon Z 8');
  assert.ok(Math.abs(camera.sliders.exposure.median - 0.9) <= 0.1, String(camera.sliders.exposure.median));
  const style = applyResult(EMPTY_STYLE, result, 1000);
  assert.equal(priorPhotos(style), 12);
  const lean = leaningFor(style, 'exposure');
  assert.ok(lean && lean.multiplier > 1.1, 'people who go further than Auto get a stronger suggestion');

  const stop = new AbortController();
  const partial = await runCalibration(steps.length, async (i) => { if (i === 2) stop.abort(); return steps[i]; }, () => undefined, stop.signal);
  assert.equal(partial.stopped, true);
  assert.equal(partial.calibration.pairsUsed, 3, 'stops after the current pair and keeps what it learnt');
});

test('Lightroom settings are matched by base name and used only where they agree with the pictures', async () => {
  const recipe = { exposure: 0.8, warmth: 0, colour: 0 };
  const steps = Array.from({ length: 6 }, (_, i) => ({ samples: pairSamples(scene, rendered(scene, recipe), meta(`c${i}cccccc`)), auto: null }));
  const lines = Array.from({ length: 6 }, (_, i) => JSON.stringify({ file: `C:/Photos/DSC_${i}.NEF`, develop: { Exposure2012: 0.36, Contrast2012: 80 } })).join('\n');
  const { byStem, photos } = catalogueByStem(lines);
  assert.equal(photos, 6);
  const result = await runCalibration(6, async (i) => steps[i], () => undefined, new AbortController().signal, byStem, (i) => `dsc_${i}`);
  assert.deepEqual(result.catalogue, { matched: 6, agreeing: ['exposure'] });
  assert.equal(result.fits[0].recipe.exposure, 0.9, 'the catalogue value (0.36 EV = 0.9 units) where it agreed');
  assert.ok(Math.abs(result.fits[0].recipe.contrast) < 0.2, 'contrast 80 disagreed with the pictures, so the pixel fit stands');
});

test('a desktop-tool scan file is read strictly', () => {
  const s = pairSamples(scene, rendered(scene, { exposure: 0.3, warmth: 0, colour: 0 }), meta('dddddddd'));
  const good = readSamplesFile(JSON.stringify({ schema: STYLE_SAMPLES_SCHEMA, pairs: [s, { ...s, path: '/x' }] }));
  assert.equal(good?.pairs.length, 1);
  assert.equal(good?.malformed, 1);
  assert.equal(readSamplesFile('{"schema":"other","pairs":[]}'), null);
  assert.equal(readSamplesFile('not json'), null);
});

test('the Jobs bar names the learning job, lets it be stopped, and its receipt says it saved nothing', () => {
  const running = { ...newJob('j1', 'learn-style', null, 10, 0), done: 3 };
  const view = contractJobs({ jobs: [running] } as unknown as V3Snapshot);
  assert.equal(view.jobs[0].canStop, true);
  const stopped = endJob(running, 1, true);
  const receipts = contractJobs({ jobs: [stopped] } as unknown as V3Snapshot).receipts;
  assert.match(receipts[0].summary, /3/);
  assert.equal(receipts[0].failed, false);
});
