import assert from 'node:assert/strict';
import test from 'node:test';
import { hasNativeDevelop16, hasNativeRaw } from './desktopShell';

test('the phone and tablet apps have the native 16-bit develop; the other native commands stay desktop only', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  try {
    g.window = { __TAURI_INTERNALS__: {} };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)' }, configurable: true });
    assert.equal(hasNativeDevelop16(), true);
    assert.equal(hasNativeRaw(), false);
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' }, configurable: true });
    assert.equal(hasNativeDevelop16(), true);
    assert.equal(hasNativeRaw(), true);
    delete g.window;
    assert.equal(hasNativeDevelop16(), false, 'a browser has no native develop');
  } finally {
    if (saved.window === undefined) delete g.window; else g.window = saved.window;
    if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
  }
});
