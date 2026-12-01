import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataPanelState, emailCheck, planName, planOfflineUntil } from './accountFacts';
import { signInOptions } from '../../core/signInOptions';

test('the email line says verified only when the session says so; unknown stays unknown', () => {
  assert.equal(emailCheck(null), 'unknown');
  assert.equal(emailCheck({ email: 'sam@example.com', emailVerified: true }), 'verified');
  assert.equal(emailCheck({ email: 'sam@example.com', emailVerified: false }), 'unverified');
  assert.equal(emailCheck({ email: 'sam@example.com' }), 'unknown');
  assert.equal(emailCheck({ emailVerified: false }), 'unknown', 'no email, nothing to verify');
});

test('the plan is Basic unless this device holds verified Pro', () => {
  assert.equal(planName({ kind: 'checking' }), 'checking');
  assert.equal(planName({ kind: 'free' }), 'basic');
  assert.equal(planName({ kind: 'pro-key' }), 'pro');
  assert.equal(planName({ kind: 'pro-account', offlineUntilMs: 5, owned: false }), 'pro');
  assert.equal(planOfflineUntil({ kind: 'pro-account', offlineUntilMs: 5, owned: false }), 5);
  assert.equal(planOfflineUntil({ kind: 'pro-account', offlineUntilMs: 5, owned: true }), null, 'bought outright has no offline deadline');
  assert.equal(planOfflineUntil({ kind: 'free' }), null);
});

test('download my data and delete my account: offered online, wait offline, and say when the build has no account service', () => {
  assert.equal(dataPanelState(true, true), 'ready');
  assert.equal(dataPanelState(false, true), 'offline');
  assert.equal(dataPanelState(true, false), 'unavailable');
  assert.equal(dataPanelState(false, false), 'unavailable');
});

test('all four ways in are listed on every platform; what cannot be used here says why instead of hiding', () => {
  for (const platform of ['web', 'desktop', 'ios', 'android'] as const) {
    const options = signInOptions(platform, true, true, true, true, false);
    assert.deepEqual(options.map((o) => o.provider), ['google', 'apple', 'microsoft'], platform);
    for (const option of options) assert.ok(option.available || (option.reason && option.reason.length > 0), `${platform} ${option.provider}`);
  }
  // Web: every way works. Desktop: Google and Apple through the browser; Microsoft waits for its own desktop switch.
  assert.ok(signInOptions('web', true, false, false, true).every((o) => o.available));
  const desktop = signInOptions('desktop', true, true, true, true, false);
  assert.deepEqual(desktop.map((o) => o.available), [true, true, false]);
  assert.ok(signInOptions('desktop', true, true, true, true, true).every((o) => o.available));
  // Phones: native Google, Apple and Microsoft are not built; they say so (email and password is always offered).
  assert.ok(signInOptions('ios', true, true, true, true, true).every((o) => !o.available && o.reason));
  // A build with no sign-in set up says so for each.
  assert.ok(signInOptions('web', false, false, false, true).every((o) => !o.available && /not set up/.test(o.reason ?? '')));
});
