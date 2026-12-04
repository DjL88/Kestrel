import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GENRE_TUNING, SHOOT_GENRES, genreOrderScore, isShootGenre, orderForGenre, type GenreOrderInput } from './shootGenre';

const obs = (subjects: { sharpness: number }[] | null, detail = 20) => ({
  v: 1, model: 'm', stableKey: 'k', at: 0, preview: { detail, dark: 0, bright: 0 },
  subjects: subjects?.map((s) => ({ label: 'bird', score: 0.9, size: 200, sharpness: s.sharpness })) ?? null,
}) as unknown as GenreOrderInput['cullObservation'];

describe('shoot genre', () => {
  it('Auto is exactly the cull score order', () => {
    const frames: GenreOrderInput[] = [{ id: 'a', cullScore: 60, cullObservation: obs([]) }, { id: 'b', cullScore: 80 }, { id: 'c' }, { id: 'd', cullScore: 60 }];
    assert.deepEqual(orderForGenre(frames, 'auto').map((f) => f.id), ['b', 'a', 'd', 'c']);
    assert.equal(genreOrderScore(frames[0], 'auto'), 60);
  });
  it('birds lift a sharp subject above a missed shot of equal score', () => {
    const frames = [{ id: 'miss', cullScore: 70, cullObservation: obs([]) }, { id: 'sharp', cullScore: 70, cullObservation: obs([{ sharpness: 40 }]) }];
    assert.deepEqual(orderForGenre(frames, 'birds').map((f) => f.id), ['sharp', 'miss']);
  });
  it('motorsport prefers a soft (panned) background', () => {
    const frames = [{ id: 'busy', cullScore: 70, cullObservation: obs([{ sharpness: 30 }], 80) }, { id: 'pan', cullScore: 70, cullObservation: obs([{ sharpness: 30 }], 5) }];
    assert.deepEqual(orderForGenre(frames, 'motorsport').map((f) => f.id), ['pan', 'busy']);
  });
  it('never drops a frame and keeps unscored ones last in every genre', () => {
    const frames: GenreOrderInput[] = [{ id: 'x' }, { id: 'y', cullScore: 10 }, { id: 'z', cullScore: Number.NaN }];
    for (const g of SHOOT_GENRES) assert.deepEqual(orderForGenre(frames, g).map((f) => f.id), ['y', 'x', 'z']);
  });
  it('declares what is not measured and validates input', () => {
    assert.ok(GENRE_TUNING.birds.notMeasured.includes('eye or head sharpness'));
    assert.ok(GENRE_TUNING.aviation.cropGuides.includes('horizon'));
    assert.equal(isShootGenre('birds'), true);
    assert.equal(isShootGenre('portrait'), false);
  });
});
