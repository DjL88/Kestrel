import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MIN_PEOPLE, fromFirestoreDoc, propose, readRecords } from './proposeAutoDefaults';

const fixtureText = readFileSync(new URL('../../tests/fixtures/edit-learning/synthetic-history.json', import.meta.url), 'utf8');

/** The synthetic history as if several people had shared it through Firestore (one document per line). */
function firestoreLines(people: number): string {
  const { records } = JSON.parse(fixtureText) as { records: Record<string, unknown>[] };
  const lines: string[] = [];
  for (let p = 0; p < people; p += 1) {
    for (const r of records) {
      lines.push(JSON.stringify({
        subject: `pseudonym-${p}`, receivedDay: r.day, source: 'on-device', capability: 'auto-edit', action: r.action, proposal: r.proposal, final: r.final,
        appVersion: r.appVersion, ref: 'abcdef0123456789', cameraKey: 'x', expireAt: '2028-11-29T00:00:00Z',
        context: { camera: r.camera, lens: r.lens, iso: r.iso, shutter: r.shutter, subjectKind: r.subjectKind, scene: r.scene, strength: r.strength, tuning: null },
      }));
    }
  }
  return lines.join('\n');
}

test('a device export alone is one person: no default is proposed from it', () => {
  const items = readRecords(fixtureText, 'mine.json');
  assert.equal(items.length, 60);
  const proposal = propose(items, Date.UTC(2026, 10, 30));
  assert.match(proposal.status, /never applied automatically/i);
  assert.ok(proposal.perCamera.every((g) => g.confidence === 'not enough'));
});

test('a Firestore export from enough people gives per-camera and per-kind proposals with counts and confidence', () => {
  const items = readRecords(firestoreLines(12));
  assert.equal(items.length, 720);
  const proposal = propose(items, Date.UTC(2026, 10, 30));
  const nikon = proposal.perCamera.find((g) => g.group === 'Nikon Z 8')!;
  assert.equal(nikon.people, 12);
  assert.equal(nikon.records, 240);
  assert.equal(nikon.confidence, 'medium');
  const exposure = nikon.adjustments.exposure!;
  assert.ok(exposure.value > 0.15 && exposure.value <= 0.3, String(exposure.value));
  assert.equal(proposal.perCamera.find((g) => g.group === 'Sony ILCE-7RM5')!.adjustments.exposure, undefined);
  assert.ok(proposal.perSubjectKind.some((g) => g.group === 'bird'));
  assert.ok(readRecords(firestoreLines(MIN_PEOPLE - 1)).length > 0);
  assert.ok(propose(readRecords(firestoreLines(MIN_PEOPLE - 1))).perCamera.every((g) => g.confidence === 'not enough'));
});

test('documents that are not auto-edit, or carry words outside the lists, are left out', () => {
  assert.equal(fromFirestoreDoc({ capability: 'colour', proposal: {}, final: {} }), null);
  const odd = fromFirestoreDoc({ capability: 'auto-edit', receivedDay: '2026-11-30', action: 'edited', appVersion: '26.12.0', proposal: {}, final: {}, context: { subjectKind: 'Atlantic puffin', camera: null } });
  assert.equal(odd?.record.subjectKind, null);
});
