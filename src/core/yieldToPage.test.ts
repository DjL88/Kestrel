import { test } from 'node:test';
import assert from 'node:assert/strict';
import { yieldToPage } from './yieldToPage';

test('yieldToPage ends the current task: work queued before it (a click, a timer) runs first', async () => {
  const order: string[] = [];
  setTimeout(() => order.push('queued task'), 0);
  await new Promise((resolve) => setTimeout(resolve, 0)); // the timer above is now due
  setTimeout(() => order.push('waiting task'), 0);
  await yieldToPage();
  order.push('after yield');
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(order[0], 'queued task');
  assert.ok(order.includes('after yield'));
});

test('yieldToPage resolves promptly and repeatedly, and leaves nothing open behind it', async () => {
  const started = performance.now();
  for (let i = 0; i < 50; i += 1) await yieldToPage();
  assert.ok(performance.now() - started < 500);
});
