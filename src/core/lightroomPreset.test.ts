import assert from 'node:assert/strict';
import test from 'node:test';
import { readLightroomPreset } from './lightroomPreset';

// Synthetic preset in the shape Lightroom Classic writes (attributes and elements).
const PRESET = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
 <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
  crs:PresetType="Normal" crs:UUID="ABC" crs:Version="16.0" crs:ProcessVersion="15.4"
  crs:WhiteBalance="As Shot" crs:Exposure2012="+0.40" crs:Contrast2012="+25" crs:Highlights2012="-60"
  crs:Shadows2012="+40" crs:Vibrance="+15" crs:Saturation="-10" crs:Clarity2012="+20" crs:Dehaze="+5"
  crs:Sharpness="40" crs:ConvertToGrayscale="False" crs:HasSettings="True">
  <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Test &amp; Look</rdf:li></rdf:Alt></crs:Name>
  <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 0</rdf:li><rdf:li>255, 255</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
  <crs:MaskGroupBasedCorrections/>
 </rdf:Description></rdf:RDF></x:xmpmeta>`;

test('maps only the supported sliders, with the documented factors', () => {
  const r = readLightroomPreset(PRESET);
  assert.ok(!('error' in r));
  assert.equal(r.name, 'Test & Look');
  assert.deepEqual(r.values, { exposure: 1, contrast: 0.25, highlights: -0.6, shadows: 0.4, vibrance: 0.15, colour: -0.1, warmth: 0, tint: 0 });
});

test('reports every unmapped setting by name, never dropping one', () => {
  const r = readLightroomPreset(PRESET);
  assert.ok(!('error' in r));
  assert.deepEqual(r.unmapped, ['Clarity2012', 'Dehaze', 'Sharpness', 'ToneCurvePV2012', 'MaskGroupBasedCorrections']);
  assert.ok(r.mapped.includes('ConvertToGrayscale'));
  assert.ok(!r.unmapped.includes('UUID') && !r.unmapped.includes('Name'));
});

test('black and white becomes Colour -2; custom white balance is reported, not guessed', () => {
  const r = readLightroomPreset('<x xmlns:crs="c" crs:ConvertToGrayscale="True" crs:WhiteBalance="Custom" crs:Temperature="5200" crs:Exposure2012="9"/>');
  assert.ok(!('error' in r));
  assert.equal(r.values.colour, -2);
  assert.equal(r.values.exposure, 12.5);
  assert.equal(r.values.warmth, undefined);
  assert.deepEqual(r.unmapped, ['WhiteBalance', 'Temperature']);
});

test('refuses files that are not presets, and old process versions', () => {
  assert.deepEqual(readLightroomPreset('<html></html>'), { error: 'not-preset' });
  assert.deepEqual(readLightroomPreset('<x xmlns:crs="c" crs:ProcessVersion="5.7" crs:Exposure="1"/>'), { error: 'old-process' });
  assert.deepEqual(readLightroomPreset(`<x xmlns:crs="c" crs:Exposure2012="1"/>${' '.repeat(2_000_001)}`), { error: 'too-large' });
});

const TEMPLATE = `s = {
	id = "ABC",
	internalName = "Warm Evening",
	title = "Warm \\"Evening\\"",
	type = "Develop",
	value = {
		settings = {
			ProcessVersion = "11.0",
			WhiteBalance = "As Shot",
			Exposure2012 = 0.5,
			Contrast2012 = 20,
			Clarity2012 = 10,
			ConvertToGrayscale = false,
			ToneCurvePV2012 = {
				0,
				0,
				255,
				255,
			},
		},
	},
	version = 0,
}`;

test('reads a .lrtemplate with the same mapping and the same honest report', () => {
  const r = readLightroomPreset(TEMPLATE);
  assert.ok(!('error' in r));
  assert.equal(r.values.exposure, 1.25);
  assert.equal(r.values.contrast, 0.2);
  assert.deepEqual(r.unmapped, ['Clarity2012', 'ToneCurvePV2012']);
  assert.ok(r.mapped.includes('Exposure2012') && r.mapped.includes('ConvertToGrayscale'));
  assert.equal(r.name, 'Warm "Evening"');
});

test('a .lrtemplate without settings, or with an old process version, is refused, not guessed', () => {
  assert.deepEqual(readLightroomPreset('s = { id = "x", title = "none" }'), { error: 'not-preset' });
  const old = readLightroomPreset('s = { value = { settings = { ProcessVersion = "5.7", Exposure = 1, }, }, }');
  assert.deepEqual(old, { error: 'old-process' });
});
