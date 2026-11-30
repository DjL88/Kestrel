import assert from 'node:assert/strict';
import test from 'node:test';
import { esc, href, renderReport, type ReportData } from './report';
import { autoVerdicts, chooseToDevelop, cullFacts, cullVerdicts, geoMean, maskBuckets, maskVerdicts, ratingAgreement, rawVerdicts, readVerdict, xmpRatingText, type CullRow } from './stats';

const row = (name: string, tier: CullRow['tier'], rating: number | null, rejected = false, groupId = name, groupRank = 0): CullRow => ({ name, tier, rating, rejected, groupId, groupRank });

test('a favourite tiered Review fails; favourites tiered Best or Good pass', () => {
  const ok = ratingAgreement([row('a', 'best', 5), row('b', 'good', 4), row('c', 'review', 2)]);
  assert.equal(ok.favourites, 2);
  assert.equal(cullVerdicts(ok)[0].verdict, 'PASS');
  const bad = ratingAgreement([row('a', 'best', 5), row('b', 'review', 4)]);
  const v = cullVerdicts(bad)[0];
  assert.equal(v.verdict, 'FAIL');
  assert.match(v.detail, /in Review: b/);
});

test('a reject tiered Best fails; a reject is never counted as a favourite', () => {
  const a = ratingAgreement([row('a', 'best', 5, true), row('b', 'review', null, true)]);
  assert.equal(a.favourites, 0);
  assert.equal(a.rejects, 2);
  assert.deepEqual(a.rejectsInBest, ['a']);
  const v = cullVerdicts(a);
  assert.equal(v[0].verdict, 'NOT RUN');
  assert.equal(v[1].verdict, 'FAIL');
});

test('no ratings at all: both culling checks are NOT RUN, never PASS', () => {
  const v = cullVerdicts(ratingAgreement([row('a', 'best', null), row('b', 'review', 0)]));
  assert.deepEqual(v.map((r) => r.verdict), ['NOT RUN', 'NOT RUN']);
});

test('unmeasured photos are left out of the rating comparison', () => {
  const a = ratingAgreement([row('a', null, 5), row('b', 'good', 5)]);
  assert.equal(a.favourites, 1);
});

test('a burst led by a favourite is counted', () => {
  const a = ratingAgreement([row('a', 'best', 3, false, 'g', 0), row('b', 'good', 5, false, 'g', 1), row('c', 'best', 5, false, 'h', 0)]);
  assert.equal(a.groupsWithFavourite, 2);
  assert.equal(a.groupsLedByFavourite, 1);
  assert.match(cullFacts(a).join(' '), /1 of 2/);
});

test('RAW verdicts use the gate targets and name the misses', () => {
  const good = { name: 'x.NEF', detailRatio: 1.02, gradientRatio: 1.01, noiseRatio: 0.9, dE: 1.5, dL: -0.4, toneMaxDiff: 1.2 };
  assert.ok(rawVerdicts([good]).every((r) => r.verdict === 'PASS'));
  const soft = { ...good, name: 'y.NEF', detailRatio: 0.6, dL: 1.2 };
  const v = rawVerdicts([good, soft]);
  const detail = v.find((r) => r.check.startsWith('Detail'))!;
  assert.equal(detail.verdict, 'FAIL');
  assert.match(detail.detail, /1 of 2 files meet it; misses: y\.NEF 0\.600/);
  assert.equal(v.find((r) => r.check.startsWith('Lightness'))!.verdict, 'FAIL');
  assert.equal(rawVerdicts([])[0].verdict, 'NOT RUN');
});

test('geometric mean ignores non-positive values', () => {
  assert.ok(Math.abs(geoMean([0.5, 2]) - 1) < 1e-12);
  assert.ok(Number.isNaN(geoMean([0, -1])));
});

test('mask buckets by subject size, and NOT RUN without masks', () => {
  const rows = [
    { name: 'a', iou: 0.9, boundaryF: 0.8, truthShare: 0.1, confidence: 'high' },
    { name: 'b', iou: 0.5, boundaryF: 0.4, truthShare: 0.01, confidence: 'medium' },
    { name: 'c', iou: 0.2, boundaryF: 0.1, truthShare: 0.001, confidence: 'low' },
  ];
  const b = maskBuckets(rows);
  assert.deepEqual(b.map((x) => x.n), [1, 1, 1]);
  const v = maskVerdicts(rows, true);
  assert.deepEqual(v.map((r) => r.verdict), ['FAIL', 'FAIL', 'PASS']);
  assert.equal(maskVerdicts([], false)[0].verdict, 'NOT RUN');
  assert.equal(maskVerdicts([], true)[0].verdict, 'NOT RUN');
});

test('auto edit fails when it adds clipping or crushing, or cannot render', () => {
  const base = { name: 'a', verdict: 'improved', clippedBefore: 0.001, clippedAfter: 0.0015, crushedBefore: 0, crushedAfter: 0, blocked: null };
  assert.ok(autoVerdicts([base]).every((r) => r.verdict === 'PASS'));
  assert.equal(autoVerdicts([{ ...base, clippedAfter: 0.01 }])[0].verdict, 'FAIL');
  assert.equal(autoVerdicts([{ ...base, crushedAfter: 0.01 }])[1].verdict, 'FAIL');
  assert.equal(autoVerdicts([{ ...base, blocked: 'no' }]).at(-1)!.verdict, 'FAIL');
  assert.equal(autoVerdicts([])[0].verdict, 'NOT RUN');
});

test('reading: a failure fails, a skipped HEIC does not', () => {
  assert.equal(readVerdict(3, [], [{ name: 'a.heic', problem: 'skipped' }]).verdict, 'PASS');
  assert.equal(readVerdict(3, [{ name: 'b.nef', problem: 'x' }], []).verdict, 'FAIL');
  assert.equal(readVerdict(0, [], []).verdict, 'NOT RUN');
});

test('xmp:Rating is read in attribute and element form', () => {
  assert.equal(xmpRatingText('<rdf:Description xmp:Rating="4"/>'), '4');
  assert.equal(xmpRatingText("<rdf:Description xmp:Rating='-1'/>"), '-1');
  assert.equal(xmpRatingText('<xmp:Rating>5</xmp:Rating>'), '5');
  assert.equal(xmpRatingText('<xmp:Label>Red</xmp:Label>'), null);
});

test('develop choice: burst tops and rated photos first, in shooting order, within the limit', () => {
  const rows = [
    { name: 'a', groupRank: 0, order: 0, rated: false },
    { name: 'b', groupRank: 1, order: 1, rated: true },
    { name: 'c', groupRank: 2, order: 2, rated: false },
    { name: 'd', groupRank: 0, order: 3, rated: false },
  ];
  assert.deepEqual(chooseToDevelop(rows, 3).map((r) => r.name), ['a', 'b', 'd']);
  assert.deepEqual(chooseToDevelop(rows, 10).map((r) => r.name), ['a', 'b', 'c', 'd']);
  assert.deepEqual(chooseToDevelop(rows, 0), []);
});

test('report escapes file names and encodes picture links', () => {
  assert.equal(esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  assert.equal(href('photos/0001-a b#c/thumb.jpg'), 'photos/0001-a%20b%23c/thumb.jpg');
  const data: ReportData = {
    title: 'T', createdAt: 'now', folderLabel: 'f', engine: 'wasm', commit: 'abc', platform: 'p', node: 'v',
    counts: { found: 1, measured: 1, developed: 0, ignored: 0 }, settings: [], notes: [], facts: [],
    summary: [{ area: 'Culling', check: 'c', verdict: 'FAIL', detail: 'd' }],
    groups: [{ groupId: 'g', scene: 0, members: [{ name: '<script>.jpg', thumb: 'photos/x/thumb.jpg', tier: 'review', score: 40, rating: 5, rejected: false, reasons: ['Soft'], groupRank: 0, groupSize: 1, problem: null, developed: false, anchor: 'x' }] }],
    developed: [], maskBuckets: null,
  };
  const html = renderReport(data);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /✗ FAIL/);
  assert.match(html, /Favourite in Review/);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /lang="en-GB"/);
});
