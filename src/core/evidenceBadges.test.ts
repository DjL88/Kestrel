import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evidenceFor } from './evidenceBadges';

describe('evidenceFor', () => {
  it('never calls a RAW decoded unless the sensor data was used', () => {
    assert.equal(evidenceFor({ kind: 'raw', measured: false }).picture, 'embedded-preview');
    assert.equal(evidenceFor({ kind: 'raw', fromSensor: false, measured: false }).picture, 'embedded-preview');
    assert.equal(evidenceFor({ kind: 'raw', fromSensor: true, measured: false }).picture, 'raw-decoded');
    assert.equal(evidenceFor({ kind: 'jpeg', fromSensor: true, measured: false }).picture, 'picture-file');
    assert.equal(evidenceFor({ kind: 'unsupported', measured: false }).picture, 'unknown');
  });
  it('keeps unknown as unknown', () => {
    assert.deepEqual(evidenceFor({ kind: 'jpeg', measured: false }), { picture: 'picture-file', subject: 'unknown', species: 'unknown', focus: 'unknown' });
  });
  it('treats model answers as estimates, never measurements', () => {
    const ev = evidenceFor({ kind: 'jpeg', measured: true, subjectSource: 'detector', speciesSource: 'model' });
    assert.equal(ev.subject, 'estimated');
    assert.equal(ev.species, 'estimated');
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, subjectSource: 'focus-point' }).subject, 'estimated');
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, subjectSource: 'outline' }).subject, 'measured');
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, speciesSource: 'person' }).species, 'yours');
  });
  it('measures focus only inside a recorded focus box', () => {
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, focusSharpness: 0.4 }).focus, 'measured');
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, focusSharpness: null }).focus, 'estimated');
    assert.equal(evidenceFor({ kind: 'jpeg', measured: true, focusSharpness: Number.NaN }).focus, 'estimated');
  });
});
