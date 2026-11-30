import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choiceWeight, isYourChoice, marksFromXmp, readCameraMarks, xmpPacket } from './cameraChoice';

const encode = (text: string) => new TextEncoder().encode(text);

/** A synthetic TIFF-like head with an XMP packet in the middle, as a NEF carries it. */
function fileWith(xmp: string): Uint8Array {
  const head = new Uint8Array(4096);
  head.set([0x49, 0x49, 0x2a, 0x00]);
  const packet = encode(`<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>${xmp}<?xpacket end="w"?>`);
  const out = new Uint8Array(head.length + packet.length + 2048);
  out.set(head); out.set(packet, head.length);
  return out;
}

const attr = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:Rating="3" xmp:Label="Red"/></rdf:RDF></x:xmpmeta>';
const element = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description><xmp:Rating>5</xmp:Rating></rdf:Description></rdf:RDF></x:xmpmeta>';

test('reads a rating and label from an XMP packet inside the file', () => {
  assert.deepEqual(readCameraMarks(fileWith(attr)), { rating: 3, label: 'Red', source: 'xmp' });
  assert.deepEqual(readCameraMarks(fileWith(element)), { rating: 5, label: null, source: 'xmp' });
  assert.ok(xmpPacket(fileWith(attr))!.startsWith('<x:xmpmeta'));
});

test('no packet, zero, or a reject flag: unknown, never a choice and never a rejection', () => {
  assert.deepEqual(readCameraMarks(new Uint8Array(100)), { rating: null, label: null, source: null });
  assert.deepEqual(readCameraMarks(null), { rating: null, label: null, source: null });
  const reject = marksFromXmp('<x:xmpmeta><rdf:Description xmp:Rating="-1"/></x:xmpmeta>');
  assert.equal(reject.rating, null);
  assert.equal(isYourChoice({ camera: reject }), false);
  assert.equal(marksFromXmp('<x:xmpmeta xmp:Rating="0"></x:xmpmeta>').rating, null);
  // An unclosed packet is not read.
  assert.equal(xmpPacket(encode('<x:xmpmeta xmp:Rating="4"')), null);
});

test('Your choice: the person first, then the camera; set aside always wins', () => {
  const camera = { rating: 3, label: null, source: 'xmp' as const };
  assert.equal(isYourChoice({ camera }), true);
  assert.equal(isYourChoice({ decision: 'reject', camera }), false);
  assert.equal(isYourChoice({ decision: 'keep' }), true);
  assert.equal(isYourChoice({ rating: 2 }), true);
  assert.equal(isYourChoice({}), false);
  assert.equal(isYourChoice({ camera: { rating: null, label: 'Green', source: 'xmp' } }), true);
  assert.ok(choiceWeight({ rating: 5 }) > choiceWeight({ camera }));
  assert.ok(choiceWeight({ camera }) > choiceWeight({ decision: 'keep' }));
  assert.equal(choiceWeight({ decision: 'reject', rating: 5 }), 0);
});
