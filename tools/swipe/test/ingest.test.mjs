import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ingest, formatReport } from '../ingest-labels.mjs';
import { exifJpeg } from './helpers.mjs';
import { buildExport } from '../lib/exchange.js';

const rec = (id, n, extra = {}) => ({ type: 'verdict', id, ts: `2026-11-29T09:00:${String(n).padStart(2, '0')}Z`, sessionId: 's', appVersion: '1.0.0', mode: 'judge', itemId: `i_${n}`, hash: `h${n}`, srcHash: `s${n}`, width: 4000, height: 3000, thumbWidth: 256, thumbHeight: 192, captured: null, variants: [{ pos: 0, key: 'exposure=0.3', params: { exposure: 0.3, warmth: 0, tint: 0, saturation: 1, contrast: 1, highlights: 0, shadows: 0 } }], verdict: 'good', picked: null, tags: [], ms: 1000, reshowOf: null, ...extra });
const file = (records) => buildExport(records, { now: new Date(Date.UTC(2026, 10, 29, 12, 0, 0)) }).jsonl;

test('ingest merges two exports, drops duplicates and undone answers, and reports counts and consistency', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'swipe-ingest-'));
  const a = [rec('r1', 1), rec('r2', 2, { verdict: 'bad' }), rec('r3', 3), rec('r4', 1, { reshowOf: 'r1' }), rec('r5', 5, { verdict: 'bad' }), rec('r6', 2, { reshowOf: 'r2', verdict: 'bad' })];
  const b = [rec('r2', 2, { verdict: 'bad' }), rec('r7', 7, { verdict: 'too_dark' }), { type: 'undo', id: 'u1', undoes: 'r3', sessionId: 's', ts: '2026-11-29T09:10:00Z' }, rec('r8', 8, { mode: 'pick', verdict: 'pick', picked: 'exposure=0.3', variants: [{ pos: 0, key: 'orig', params: { exposure: 0, warmth: 0, tint: 0, saturation: 1, contrast: 1, highlights: 0, shadows: 0 } }, { pos: 1, key: 'exposure=0.3', params: { exposure: 0.3, warmth: 0, tint: 0, saturation: 1, contrast: 1, highlights: 0, shadows: 0 } }] })];
  await writeFile(join(dir, 'one.jsonl'), file(a));
  await writeFile(join(dir, 'two.jsonl'), file(b));
  await writeFile(join(dir, 'notes.jsonl'), 'hello\n');
  await writeFile(join(dir, 'readme.txt'), 'ignore me');
  const { rep, effective } = await ingest(dir);
  assert.equal(rep.files.length, 2); assert.equal(rep.ignored, 1);
  assert.equal(rep.recordsRead, 9);
  assert.equal(rep.duplicates, 1);
  assert.equal(effective.length, 7);
  assert.deepEqual(rep.byMode.judge, { good: 2, bad: 3, too_dark: 1 });
  assert.equal(rep.byMode.pick.pick, 1);
  assert.equal(rep.consistency.pairs, 2); assert.equal(rep.consistency.comparable, 2); assert.equal(rep.consistency.rate, 1);
  assert.equal(rep.conditions.judge['exposure+'].shown, 4, 'repeats are not counted as conditions');
  assert.equal(rep.conditions.pick['exposure+'].picked, 1);
  assert.match(formatReport(rep), /Same answer: 100\.0%/);
  assert.ok((await readdir(join(dir, 'ingested'))).includes('merged.jsonl'));
  // Running again reads only the exports, not the files it wrote.
  assert.equal((await ingest(dir, { write: false })).effective.length, 7);
});

test('photos are matched by file hash, or by capture time and size, never changed, and ambiguity is reported', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'swipe-ingest-'));
  const photos = await mkdtemp(join(tmpdir(), 'swipe-photos-'));
  await mkdir(join(photos, 'sub'));
  const p1 = exifJpeg({ date: '2026:03:01 12:00:00', width: 4000, height: 3000, extra: 1 });
  const p2 = exifJpeg({ orientation: 6, date: '2026:03:02 08:00:00', width: 4000, height: 3000 }); // upright size 3000x4000
  const p3a = exifJpeg({ date: '2026:03:03 09:00:00', width: 4000, height: 3000, extra: 3 });
  const p3b = exifJpeg({ date: '2026:03:03 09:00:00', width: 4000, height: 3000, extra: 5 });
  await writeFile(join(photos, 'a.jpg'), p1); await writeFile(join(photos, 'sub', 'b.JPEG'), p2);
  await writeFile(join(photos, 'c1.jpg'), p3a); await writeFile(join(photos, 'c2.jpg'), p3b);
  const before = await Promise.all(['a.jpg', 'c1.jpg'].map((n) => readFile(join(photos, n))));
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const records = [
    rec('r1', 1, { srcHash: sha(p1), captured: null }), // by file hash
    rec('r2', 2, { srcHash: 'other', captured: '2026-03-02T08:00:00', width: 3000, height: 4000 }), // by time and upright size
    rec('r3', 3, { srcHash: 'other3', captured: '2026-03-03T09:00:00' }), // two candidates
    rec('r4', 4, { srcHash: 'nope', captured: null }), // nothing
  ];
  await writeFile(join(dir, 'x.jsonl'), file(records));
  const { rep } = await ingest(dir, { photos });
  assert.deepEqual([rep.match.photosIndexed, rep.match.matched, rep.match.byHash, rep.match.ambiguous, rep.match.unmatched], [4, 2, 1, 1, 1]);
  const lines = (await readFile(rep.match.manifest, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.itemId, l.path, l.matchedBy]).sort(), [['i_1', 'a.jpg', 'file hash'], ['i_2', join('sub', 'b.JPEG'), 'capture time and size']]);
  assert.equal(lines[0].labels[0].verdict, 'good');
  const after = await Promise.all(['a.jpg', 'c1.jpg'].map((n) => readFile(join(photos, n))));
  assert.deepEqual(after, before, 'photos are untouched');
  assert.deepEqual((await readdir(photos)).sort(), ['a.jpg', 'c1.jpg', 'c2.jpg', 'sub'], 'nothing was written next to the photos');
});
