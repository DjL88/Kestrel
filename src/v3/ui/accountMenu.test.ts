import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstName, initialOf } from './AccountMenu';

test('the account button shows the first letter of the name in capitals, or nothing (the settings wheel) without one', () => {
  assert.equal(initialOf('dave leitch'), 'D');
  assert.equal(initialOf('  Éilis'), 'É');
  assert.equal(initialOf('Łukasz'), 'Ł');
  assert.equal(initialOf(''), null);
  assert.equal(initialOf('   '), null);
  assert.equal(initialOf(null), null);
});

test('the rail word is the first name only', () => {
  assert.equal(firstName('Dave Leitch'), 'Dave');
  assert.equal(firstName('  Ana   María  '), 'Ana');
  assert.equal(firstName('Cher'), 'Cher');
});
