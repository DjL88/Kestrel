import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_DAYS, CREDITS_CACHE_KEY, PLANS_PREVIEW_KEY, planState, plansOn, readCachedCredits, saveJobCredits, writeCachedCredits, type KnownCredits } from './plans';
import { DEFAULT_CREDIT_RULES } from '../../core/credits';

function memory(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

const NOW = Date.UTC(2026, 11, 1, 12);
const body = (plan: string, total = { monthlyLeft: 40, graceLeft: 0, topUpLeft: 5000 }) => ({
  plan, rules: DEFAULT_CREDIT_RULES,
  wallet: { monthlyIncluded: plan === 'basic' ? 50 : 2000, ...total, resetsAtMs: Date.UTC(2027, 0, 1), graceEndsAtMs: null, needsVerifiedSignIn: false },
});

test('the plans switch is off by default; a build or one device turns it on', () => {
  assert.equal(plansOn(undefined, memory()), false);
  assert.equal(plansOn('off', memory()), false);
  assert.equal(plansOn('on', memory()), true);
  assert.equal(plansOn(undefined, memory({ [PLANS_PREVIEW_KEY]: '1' })), true);
  assert.equal(plansOn(undefined, null), false);
});

test('switch off: nothing is locked, whatever the plan', () => {
  const s = planState(false, true, true, false, null, false);
  assert.equal(s.markLocked, false);
  assert.equal(s.plan, 'basic');
});

test('signed out or nothing known is Basic with the kite; a Pro answer or a paid grant here unlocks it', () => {
  const store = memory();
  writeCachedCredits(body('pro'), NOW, store);
  const pro = readCachedCredits(NOW, store);
  assert.equal(pro?.answer.plan, 'pro');
  assert.equal(planState(true, false, true, false, pro, false).markLocked, true, 'signed out: the account\'s answer is not used');
  assert.equal(planState(true, false, true, false, pro, false).known, null);
  assert.equal(planState(true, true, false, false, pro, false).markLocked, false, 'offline, signed in: the last answer stands');
  assert.equal(planState(true, true, true, false, null, false).markLocked, true);
  assert.equal(planState(true, false, false, true, null, false).plan, 'pro', 'a Pro key on this device, signed out and offline');
});

test('a kept answer is used for 30 days at most, and a broken one is ignored', () => {
  const store = memory();
  writeCachedCredits(body('basic'), NOW, store);
  assert.ok(readCachedCredits(NOW + (CACHE_DAYS - 1) * 86_400_000, store));
  assert.equal(readCachedCredits(NOW + (CACHE_DAYS + 1) * 86_400_000, store), null);
  assert.equal(readCachedCredits(NOW, memory({ [CREDITS_CACHE_KEY]: '{not json' })), null);
  assert.equal(readCachedCredits(NOW, memory({ [CREDITS_CACHE_KEY]: JSON.stringify({ body: body('gold'), checkedAtMs: NOW }) })), null);
});

test('a cloud save\'s credits: JPEG by size, 16-bit TIFF at the TIFF rate, unknown size as the larger', () => {
  const known: KnownCredits = { answer: { plan: 'basic', rules: DEFAULT_CREDIT_RULES, wallet: { plan: 'basic', billing: 'monthly', monthlyIncluded: 50, monthlyLeft: 50, graceLeft: 0, graceEndsAtMs: null, topUpLeft: 0, total: 50, resetsAtMs: 0, needsVerifiedSignIn: false } }, checkedAtMs: NOW };
  const files = [
    { id: 'a', name: 'a.nef', size: 50e6, isRaw: true, pixels: { width: 8256, height: 5504 } },
    { id: 'b', name: 'b.nef', size: 25e6, isRaw: true, pixels: { width: 6000, height: 4000 } },
    { id: 'c', name: 'c.nef', size: 25e6, isRaw: true },
  ];
  const r = DEFAULT_CREDIT_RULES.rates;
  assert.equal(saveJobCredits(files, 'jpeg', known)?.credits, r.saveUpTo50mp + r.saveUpTo24mp + r.saveUpTo50mp);
  const tiff = saveJobCredits(files, 'tiff16', known);
  assert.equal(tiff?.credits, 3 * r.tiff16);
  assert.equal(tiff?.canRun, false);
  assert.equal(saveJobCredits(files, 'jpeg', null), null);
});
