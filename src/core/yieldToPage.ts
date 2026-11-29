/**
 * Let the page handle what is waiting (a click, a key, a frame to draw) before the next piece of long work, then carry on
 * at once. Unlike yieldToPaint this does not wait for a frame: it only ends the current task, so a series of steps that
 * each take a few hundred milliseconds never holds the page for their sum (tests/v2-responsive-under-load.spec.ts).
 *
 * `scheduler.yield()` where the browser has it (it resumes ahead of other queued tasks), otherwise a message to ourselves,
 * which unlike setTimeout(0) is never clamped to 4 ms or throttled in a background tab. An engine with neither carries
 * straight on.
 */
export function yieldToPage(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof scheduler?.yield === 'function') return scheduler.yield();
  if (typeof MessageChannel === 'function') {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); resolve(); };
      channel.port2.postMessage(null);
    });
  }
  return Promise.resolve();
}
