import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_OFFER_MIN_RAWS, cloudOffer, MOBILE_OFFER_MIN_RAWS, minutesOf, type CloudOfferInput } from './cloudOffer';
import type { ProcessingFile } from './processingTarget';

const raw = (i: number): ProcessingFile => ({ id: `r${i}`, name: `r${i}.NEF`, size: 48_000_000, isRaw: true, pixels: { width: 6048, height: 4032 } });
const raws = (n: number) => Array.from({ length: n }, (_, i) => raw(i));
const FIBRE = 125_000_000; // 1 Gbit/s, measured by an earlier cloud save
const base = (over: Partial<CloudOfferInput> = {}): CloudOfferInput => ({
  runtime: 'browser', settings: { cloudEnabled: false, endpoint: 'https://process.example.test' }, raws: raws(8),
  heavyJobRunning: true, uplinkBytesPerSecond: FIBRE, dismissed: false, ...over,
});

test('a browser with an address set and a heavy RAW job: suggested, with both estimates', () => {
  const offer = cloudOffer(base());
  assert.ok(offer);
  assert.equal(offer.files, 8);
  assert.ok(offer.cloudMs < offer.deviceMs);
  assert.ok(minutesOf(offer.deviceMs) > minutesOf(offer.cloudMs));
});

test('never suggested without an address, once cloud is on (the consent card decides), when dismissed or idle', () => {
  assert.equal(cloudOffer(base({ settings: { cloudEnabled: false, endpoint: null } })), null);
  assert.equal(cloudOffer(base({ settings: { cloudEnabled: true, endpoint: 'https://process.example.test' } })), null);
  assert.equal(cloudOffer(base({ dismissed: true })), null);
  assert.equal(cloudOffer(base({ heavyJobRunning: false })), null);
});

test('the desktop app never suggests it; phones and tablets only for a big batch; a browser from a few RAWs', () => {
  assert.equal(cloudOffer(base({ runtime: 'desktop', raws: raws(200) })), null);
  assert.equal(cloudOffer(base({ runtime: 'mobile', raws: raws(MOBILE_OFFER_MIN_RAWS - 1) })), null);
  assert.ok(cloudOffer(base({ runtime: 'mobile', raws: raws(MOBILE_OFFER_MIN_RAWS) })));
  assert.equal(cloudOffer(base({ raws: raws(BROWSER_OFFER_MIN_RAWS - 1) })), null);
  assert.ok(cloudOffer(base({ raws: raws(BROWSER_OFFER_MIN_RAWS) })));
  // JPEGs are not RAW work: they do not count.
  assert.equal(cloudOffer(base({ raws: raws(8).map((f) => ({ ...f, isRaw: false })) })), null);
});

test('only when estimated clearly faster: an unmeasured home connection keeps quiet; a service on this computer does not', () => {
  assert.equal(cloudOffer(base({ uplinkBytesPerSecond: null })), null, 'the cautious 10 Mbit/s: sending 384 MB takes longer');
  assert.ok(cloudOffer(base({ uplinkBytesPerSecond: null, settings: { cloudEnabled: false, endpoint: 'http://127.0.0.1:8787' } })));
});

test('minutes are whole and never zero', () => {
  assert.equal(minutesOf(10_000), 1);
  assert.equal(minutesOf(9.4 * 60_000), 9);
});
