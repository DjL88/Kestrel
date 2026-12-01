import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, sanitiseSettings } from './settings';
import { v3TextFor } from '../../i18n/areas/v3';
import { LANGUAGES } from '../../core/locale';

test('Settings › Graphics processor: Auto by default, Off kept, anything else read as Auto', () => {
  assert.equal(DEFAULT_SETTINGS.graphics, 'auto');
  assert.equal(sanitiseSettings({ graphics: 'off' }).graphics, 'off');
  assert.equal(sanitiseSettings({ graphics: 'webgpu' }).graphics, 'auto');
  assert.equal(sanitiseSettings({}).graphics, 'auto');
});

test('Settings › Graphics processor has its own words in every language', () => {
  const english = v3TextFor('en-GB');
  for (const { code } of LANGUAGES) {
    const words = v3TextFor(code);
    for (const key of ['graphicsHeading', 'graphicsWhen', 'graphicsAuto', 'graphicsOff', 'graphicsNote'] as const) {
      assert.ok(words[key]?.length, `${code} ${key}`);
      if (!code.startsWith('en') && key !== 'graphicsAuto') assert.notEqual(words[key], english[key], `${code} ${key} is still English`);
    }
  }
});
