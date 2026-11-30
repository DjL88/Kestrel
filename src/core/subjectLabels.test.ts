import assert from 'node:assert/strict';
import test from 'node:test';
import vectors from '../assets/siglip2/vectors.json' with { type: 'json' };
import { makeEncoder, SIGLIP2_REVISION, TEXT_MODEL } from '../../scripts/models/make-siglip2-label-vectors.ts';
import { SIGLIP2_BASE } from './optionalModels.ts';
import { SIGLIP2_LABELS, SIGLIP2_PROMPT, readLabels, vectorFileMatches, type LabelVectorFile } from './subjectLabels.ts';

const file = vectors as LabelVectorFile;

test('the committed SigLIP 2 vectors are this label list, unit length, from the pinned export', () => {
  assert.deepEqual(SIGLIP2_LABELS.map((label) => label.id), [
    'bird', 'raptor', 'seabird', 'waterbird', 'songbird', 'mammal', 'insect', 'butterfly', 'aircraft', 'helicopter', 'vehicle', 'boat',
    'train', 'person', 'dog', 'cat', 'horse', 'landscape', 'seascape', 'sky', 'flower', 'plant', 'building', 'night-sky',
  ]);
  assert.ok(vectorFileMatches(file), 'vectors.json matches the label list; re-run scripts/models/make-siglip2-label-vectors.ts');
  assert.equal(file.dim, 768);
  assert.equal(file.textModelSha256, TEXT_MODEL.sha256);
  assert.equal(file.revision, SIGLIP2_REVISION);
  assert.ok(SIGLIP2_BASE.source.includes(SIGLIP2_REVISION), 'image pack and text vectors come from the same export revision');
  for (const entry of file.labels) assert.ok(Math.abs(Math.hypot(...entry.v) - 1) < 1e-3, entry.id);
  assert.equal(SIGLIP2_PROMPT(SIGLIP2_LABELS[0]), 'this is a photo of a bird.');
});

test('a picture vector near one label reads as that label; between two birds as the bird group; elsewhere unknown', () => {
  const v = (id: string) => file.labels.find((entry) => entry.id === id)!.v;
  const mix = (a: number[], b: number[], t: number) => a.map((x, i) => x * (1 - t) + b[i] * t);
  const plane = readLabels(v('aircraft'), file);
  assert.equal(plane.kind === 'label' && plane.best.id, 'aircraft');
  const birds = readLabels(mix(v('seabird'), v('waterbird'), 0.5), file);
  assert.ok(birds.kind === 'group' ? birds.group === 'bird' : birds.kind === 'label' && birds.best.group === 'bird');
  const between = readLabels(v('bird').map((x) => -x), file);
  assert.equal(between.kind, 'unknown');
  assert.equal(readLabels(new Array(767).fill(0.1), file).kind, 'unknown', 'a wrong-length vector is never read');
  assert.equal(readLabels(v('bird'), { ...file, labels: file.labels.slice(1) }).kind, 'unknown', 'a stale vector file is never read');
});

test('the Node tokenizer: lower-case, spaces as ▁, BPE by merge rank, byte fallback, <eos> then <pad> to 64', () => {
  const vocab: Record<string, number> = { '<pad>': 0, '<eos>': 1, '<unk>': 3, a: 10, b: 11, '▁': 12, ab: 13, '▁ab': 14, '<0xC3>': 20, '<0xA9>': 21 };
  const encode = makeEncoder({ model: { vocab, merges: [['a', 'b'], ['▁', 'ab']], unk_token: '<unk>' } });
  const ids = encode('AB ab é');
  assert.equal(ids.length, 64);
  assert.deepEqual(ids.slice(0, 6), [13, 14, 12, 20, 21, 1]);
  assert.ok(ids.slice(6).every((id) => id === 0));
  assert.equal(encode('ab '.repeat(80)).filter((id) => id !== 0).at(-1), 1, 'a long prompt still ends in <eos>');
});

test('SigLIP 2 input: channels first, normalised to -1..1 with mean and standard deviation 0.5', async () => {
  const { siglip2PixelValues, SIGLIP2_INPUT } = await import('./subjectLabels.ts');
  const plane = SIGLIP2_INPUT * SIGLIP2_INPUT;
  const rgba = new Uint8ClampedArray(plane * 4);
  for (let i = 0; i < plane; i += 1) rgba.set([255, 0, 127.5, 255], i * 4);
  const x = siglip2PixelValues(rgba);
  assert.equal(x.length, 3 * plane);
  assert.equal(x[0], 1);
  assert.equal(x[plane], -1);
  assert.ok(Math.abs(x[2 * plane] - (128 / 127.5 - 1)) < 1e-6);
  assert.throws(() => siglip2PixelValues(new Uint8ClampedArray(16)));
});

test('the kept label list claims no more than the reading: unknown is empty, a group is its name, a label leads', async () => {
  const { labelsFromReading } = await import('./subjectLabels.ts');
  assert.deepEqual(labelsFromReading({ kind: 'unknown', ranked: [] }), []);
  const ranked = [
    { id: 'raptor', group: 'bird' as const, cosine: 0.2 }, { id: 'bird', group: 'bird' as const, cosine: 0.195 },
    { id: 'aircraft', group: 'vehicle' as const, cosine: 0.1 },
  ];
  assert.deepEqual(labelsFromReading({ kind: 'group', group: 'bird', ranked }), [{ label: 'bird', score: 0.2 }]);
  assert.deepEqual(labelsFromReading({ kind: 'label', best: ranked[0], runnerUp: ranked[1], ranked }).map((l) => l.label), ['raptor', 'bird'],
    'a far-behind label of another kind is not kept');
});
