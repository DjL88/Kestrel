import assert from 'node:assert/strict';
import test from 'node:test';
import { movePlace } from './placeMotion';

// A slide that a second quick move interrupts is skipped, and the browser rejects all three of its promises. None may
// reach the page as an unhandled error (v3-places:40 saw "Transition was skipped. New ViewTransition started").
test('a skipped place slide: ready, updateCallbackDone and finished are all caught; the place still changes', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  const skipped = () => Promise.reject(new Error('Transition was skipped. New ViewTransition started'));
  const root = { dataset: {} as Record<string, string> };
  const g = globalThis as unknown as { document?: unknown; window?: unknown };
  const before = { document: g.document, window: g.window };
  g.window = { matchMedia: () => ({ matches: false }) };
  g.document = {
    documentElement: root,
    startViewTransition: (update: () => void) => { update(); return { ready: skipped(), updateCallbackDone: skipped(), finished: skipped() }; },
  };
  let applied = 0;
  try {
    movePlace('add', 'choose', () => { applied += 1; }, false);
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    process.off('unhandledRejection', onUnhandled);
    g.document = before.document;
    g.window = before.window;
  }
  assert.equal(applied, 1);
  assert.deepEqual(unhandled, []);
  assert.equal(root.dataset.v3Going, undefined);
});
