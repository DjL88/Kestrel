import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPANION_PREVIEW_EDGE, captionAsText, captionPrompt, checkCompanionPreview, companionBlock, inspectJpeg, parseCaption, parseTagSuggestions, tagSuggestionPrompt } from '../core/aiCompanion';
import { AiReviewError } from './aiProviders';
import { companionFor, type CompanionRequest } from './aiCompanion';
import { STUB_CAPTION, stubAsk, stubProviderSettings } from './aiCompanionStub';

/** A tiny, hand-built JPEG header: SOI, optional segments, SOF0 with the size, EOI. No decoding needed. */
function jpeg(width: number, height: number, segments: number[][] = []): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x01, 0x01, 0x11, 0x00];
  const bytes = [0xff, 0xd8, ...segments.flat(), ...sof, 0xff, 0xd9];
  return btoa(String.fromCharCode(...bytes));
}
const seg = (marker: number, text: string) => [0xff, marker, 0x00, text.length + 2, ...[...text].map((c) => c.charCodeAt(0))];
const GOOD = jpeg(1024, 683, [seg(0xe0, 'JFIF\0')]);
const asked: CompanionRequest = { previewOn: true, askedByPerson: true, peopleInPhoto: false, personConfirmedPhoto: false };
const context = { languageName: 'Welsh', personTags: ['heron'], dismissed: ['mud'], ownSpecies: null };

test('the preview check accepts a clean 1,024 px JPEG and refuses a big one, EXIF, GPS, XMP, IPTC, comments and non-JPEGs', () => {
  assert.deepEqual(checkCompanionPreview(GOOD), { ok: true, width: 1024, height: 683 });
  assert.equal(checkCompanionPreview(`data:image/jpeg;base64,${GOOD}`).ok, true);
  assert.equal(checkCompanionPreview(jpeg(1024, 683, [seg(0xe2, 'ICC_PROFILE\0')])).ok, true, 'a colour profile is not metadata about the person');
  assert.deepEqual(checkCompanionPreview(jpeg(4000, 3000)), { ok: false, reason: 'tooLarge' });
  for (const [name, s] of [['EXIF', seg(0xe1, 'Exif\0\0GPS')], ['XMP', seg(0xe1, 'http://ns.adobe.com/xap')], ['IPTC', seg(0xed, 'Photoshop 3.0')], ['comment', seg(0xfe, '/home/me/IMG_0001.NEF')]] as const) {
    assert.deepEqual(checkCompanionPreview(jpeg(1024, 683, [s])), { ok: false, reason: 'hasMetadata' }, name);
  }
  assert.deepEqual(checkCompanionPreview('not base64 !!'), { ok: false, reason: 'notJpeg' });
  assert.deepEqual(checkCompanionPreview(btoa('PNG data')), { ok: false, reason: 'notJpeg' });
  assert.equal(inspectJpeg(GOOD)?.width, COMPANION_PREVIEW_EDGE);
});

test('consent gating: nothing is asked without the switch, a provider, agreement, a button press or (for people) confirmation', async () => {
  const gate = { previewOn: true, provider: { kind: 'gemini', consented: true }, askedByPerson: true, peopleInPhoto: false, personConfirmedPhoto: false };
  assert.equal(companionBlock(gate), null);
  assert.equal(companionBlock({ ...gate, previewOn: false }), 'switchedOff');
  assert.equal(companionBlock({ ...gate, provider: null }), 'noProvider');
  assert.equal(companionBlock({ ...gate, provider: { kind: 'gemini', consented: false } }), 'noConsent');
  assert.equal(companionBlock({ ...gate, provider: { kind: 'inflight', consented: true } }), 'ownerOnlyProvider');
  assert.equal(companionBlock({ ...gate, askedByPerson: false }), 'notAsked');
  assert.equal(companionBlock({ ...gate, peopleInPhoto: true }), 'peopleNeedConfirmation');
  assert.equal(companionBlock({ ...gate, peopleInPhoto: true, personConfirmedPhoto: true }), null);

  // The same through the adapter: the provider is never called.
  const stub = stubAsk();
  const cases: [string, ReturnType<typeof stubProviderSettings> | null, CompanionRequest][] = [
    ['switch off', stubProviderSettings(), { ...asked, previewOn: false }],
    ['no provider', null, asked],
    ['no agreement', { ...stubProviderSettings(), consent: null }, asked],
    ['wrong destination agreed', { ...stubProviderSettings(), consent: 'review-1@api.anthropic.com' }, asked],
    ['not pressed', stubProviderSettings(), { ...asked, askedByPerson: false }],
    ['people, unconfirmed', stubProviderSettings(), { ...asked, peopleInPhoto: true }],
    ['owner-only kind', stubProviderSettings({ kind: 'inflight' }), asked],
  ];
  for (const [name, settings, request] of cases) {
    const result = await companionFor(settings, stub.ask).suggestTags(GOOD, context, request);
    assert.equal(result.ok, false, name);
  }
  assert.equal(stub.calls.length, 0, 'nothing was sent in any blocked case');
  const ok = await companionFor(stubProviderSettings(), stub.ask).suggestTags(GOOD, context, { ...asked, peopleInPhoto: true, personConfirmedPhoto: true });
  assert.equal(ok.ok, true);
  assert.equal(stub.calls.length, 1);
});

test('a preview that is too big or carries metadata is never sent', async () => {
  const stub = stubAsk();
  const provider = companionFor(stubProviderSettings(), stub.ask);
  assert.deepEqual(await provider.writeCaption(jpeg(4000, 3000), { languageName: 'English', facts: {} }, asked), { ok: false, reason: 'badPreview' });
  assert.deepEqual(await provider.writeCaption(jpeg(1024, 683, [seg(0xe1, 'Exif\0\0')]), { languageName: 'English', facts: {} }, asked), { ok: false, reason: 'badPreview' });
  assert.equal(stub.calls.length, 0);
});

test('prompts carry the language and the person\'s facts only, never a key, a path or the tags as claims', () => {
  const tags = tagSuggestionPrompt(context);
  assert.match(tags, /Welsh/); assert.match(tags, /heron/); assert.match(tags, /unsure/);
  const none = captionPrompt({ languageName: 'English', facts: {} });
  assert.match(none, /told you nothing else/);
  assert.match(none, /ONLY if the photographer said so/);
  const some = captionPrompt({ languageName: 'English', facts: { subject: 'little egret', place: 'Rye Harbour' } });
  assert.match(some, /little egret/); assert.match(some, /Rye Harbour/);
  assert.doesNotMatch(some + tags, /stub-not-a-real-key|\.NEF|GPS/);
});

test('tag suggestions: new ones only, species are always "might be", and the person\'s tags and species head win', async () => {
  const stub = stubAsk();
  const result = await companionFor(stubProviderSettings(), stub.ask).suggestTags(GOOD, context, asked);
  assert.ok(result.ok);
  if (!result.ok) return;
  const byLabel = Object.fromEntries(result.value.map((s) => [s.label, s]));
  assert.equal(byLabel['kingfisher'].maybe, true, 'a type is never presented as certain');
  assert.equal(byLabel['kingfisher'].group, 'type');
  assert.equal(byLabel['bird'].maybe, false);
  // Dismissed, existing and duplicate tags are not offered; with an own-species answer no species or type is offered at all.
  const text = JSON.stringify({ tags: [{ label: 'Heron', group: 'subject', unsure: false }, { label: 'mud', group: 'scene', unsure: false }, { label: 'bird', group: 'subject', unsure: false }, { label: 'BIRD', group: 'subject', unsure: false }, { label: 'osprey', group: 'type', unsure: false }, { label: '<b>x</b>'.repeat(30), group: 'scene', unsure: false }, { label: 'x', group: 'bogus', unsure: false }] });
  assert.deepEqual(parseTagSuggestions(text, { personTags: ['heron'], dismissed: ['mud'], ownSpecies: 'grey heron' })?.map((s) => s.label), ['bird']);
  assert.equal(parseTagSuggestions('nonsense', context), null);
  assert.deepEqual(parseTagSuggestions('{"tags": []}', context), []);
});

test('captions: short, a few hashtags, alt text, editable plain text; an unsure claim cannot hide in a hashtag', async () => {
  const stub = stubAsk((prompt) => (/caption/i.test(prompt) ? { ...STUB_CAPTION, caption: '<i>Hello</i> https://x.example ' + 'a'.repeat(400), hashtags: ['#birds', 'birds', 'Kingfisher', 'two words', 'a', 'b', 'c', 'd'], unsure: ['kingfisher'] } : {}));
  const result = await companionFor(stubProviderSettings(), stub.ask).writeCaption(GOOD, { languageName: 'English', facts: {} }, asked);
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.ok(result.value.caption.length <= 280);
  assert.doesNotMatch(result.value.caption, /<|https?:/);
  assert.ok(result.value.hashtags.length <= 5);
  assert.ok(!result.value.hashtags.some((h) => /kingfisher/i.test(h)), 'a hashtag made from an unsure claim is dropped');
  assert.deepEqual(result.value.uncertain, ['kingfisher']);
  assert.equal(new Set(result.value.hashtags.map((h) => h.toLowerCase())).size, result.value.hashtags.length);
  assert.equal(captionAsText({ caption: 'Hi', hashtags: ['a', 'b'] }), 'Hi\n\n#a #b');
  assert.equal(parseCaption('{"caption":"","altText":"x"}'), null);
});

test('failure is a calm result, never a throw, and carries no key or preview', async () => {
  const request = { ...asked };
  for (const reason of ['key', 'offline', 'timeout', 'refused', 'unreadable', 'switchedOff'] as const) {
    const stub = stubAsk(() => { throw new AiReviewError(reason, 'secret stub-not-a-real-key'); });
    const r = await companionFor(stubProviderSettings(), stub.ask).suggestTags(GOOD, context, request);
    assert.deepEqual(r, { ok: false, reason });
  }
  const boom = stubAsk(() => { throw new Error('boom'); });
  assert.deepEqual(await companionFor(stubProviderSettings(), boom.ask).writeCaption(GOOD, { languageName: 'English', facts: {} }, request), { ok: false, reason: 'other' });
  const bad = stubAsk(() => ({ unexpected: true }));
  assert.deepEqual(await companionFor(stubProviderSettings(), bad.ask).suggestTags(GOOD, context, request), { ok: false, reason: 'unreadable' });
  const controller = new AbortController(); controller.abort();
  const gone = stubAsk(() => { throw new Error('aborted'); });
  assert.deepEqual(await companionFor(stubProviderSettings(), gone.ask).suggestTags(GOOD, context, request, controller.signal), { ok: false, reason: 'cancelled' });
});

test('what would be sent: the stub records one request, with the person\'s agreed destination and the checked preview only', async () => {
  const stub = stubAsk();
  await companionFor(stubProviderSettings(), stub.ask).writeCaption(GOOD, { languageName: 'English', facts: { subject: 'avocet' } }, asked);
  assert.equal(stub.calls.length, 1);
  assert.equal(stub.calls[0].preview, GOOD);
  assert.match(stub.calls[0].consent, /^review-1@generativelanguage\.googleapis\.com$/);
  assert.match(stub.calls[0].prompt, /avocet/);
});
