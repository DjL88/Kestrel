import assert from 'node:assert/strict';
import test from 'node:test';
import { LANGUAGES } from '../../core/locale';
import { v3TextFor } from '../../i18n/areas/v3';
import { V3_COMMANDS } from './input/commands';

/**
 * Users see "InFlight" (26.12.0), never the internal names V2 and V3 (owner, 1 Dec 2026: "V3 is internal naming only").
 * Every word the app shows, in every language, is checked.
 */
test('no word the app shows names V2 or V3, in any language', () => {
  for (const { code } of LANGUAGES) {
    const words = v3TextFor(code) as Record<string, string>;
    for (const [key, text] of Object.entries(words)) {
      assert.doesNotMatch(text, /\bV ?[23]\b/i, `${code}.${key}: ${text}`);
    }
  }
});

test('the game controller switch says what it does, without the old studio\'s name', () => {
  for (const { code } of LANGUAGES) {
    const words = v3TextFor(code) as Record<string, string>;
    assert.ok(words.gamepadSwitch && words.gamepadSwitch.length < 60, `${code}: ${words.gamepadSwitch}`);
  }
  assert.equal((v3TextFor('en-GB') as Record<string, string>).gamepadSwitch, 'Use a game controller');
});

test('the menu bar\'s commands have words in every language', () => {
  for (const { code } of LANGUAGES) {
    const words = v3TextFor(code) as Record<string, string>;
    for (const command of V3_COMMANDS) assert.ok(words[command.label], `${code}: ${command.id} (${command.label})`);
  }
});
