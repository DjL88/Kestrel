import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateRawExtension } from './rawDevelop';

test('accepts Nikon and other native RAW extensions case-insensitively', () => {
  for (const extension of ['NEF', 'nrw', 'Cr3', 'arw', 'raf', 'dng', 'orf', 'rw2', 'pef', 'srw', '3fr']) {
    assert.equal(validateRawExtension(extension), extension.toLowerCase());
  }
});

test('rejects unsupported and path-like extensions rather than treating them as NEF', () => {
  for (const extension of ['', 'jpg', 'jpeg', 'tiff', 'unknown', '../nef', 'nef/../../tmp', '.nef', 'nef\\\\', 'n-e-f', 'nef\\u0000']) {
    assert.throws(() => validateRawExtension(extension), /not supported/);
  }
});

test('rejects misleadingly long suffixes rather than truncating them', () => {
  for (const extension of ['nefgarbage', 'cr3backup', 'NEF.jpeg']) {
    assert.throws(() => validateRawExtension(extension), /not supported/);
  }
});

test('the native half develop\'s answer: the full develop\'s size, then the picture', async () => {
  const { splitHalfAnswer } = await import('./rawDevelop');
  const picture = new Uint8Array([2, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0]);
  const answer = new Uint8Array(8 + picture.length);
  new DataView(answer.buffer).setUint32(0, 8256, true);
  new DataView(answer.buffer).setUint32(4, 5504, true);
  answer.set(picture, 8);
  const split = splitHalfAnswer(answer.buffer);
  assert.deepEqual(split.fullSize, { width: 8256, height: 5504 });
  assert.deepEqual(new Uint8Array(split.picture), picture);
  // An unknown full size (0 × 0) says so rather than guess.
  new DataView(answer.buffer).setUint32(0, 0, true);
  assert.equal(splitHalfAnswer(answer.buffer).fullSize, null);
  assert.throws(() => splitHalfAnswer(new ArrayBuffer(4)));
});

test('Android sends a native develop the file as base64; elsewhere as bytes', async () => {
  const { nativeFileArgument, fileBase64 } = await import('./rawDevelop');
  const bytes = new Uint8Array(0x8000 * 3 * 2 + 7).map((_, index) => (index * 31 + 7) & 0xff);
  const file = new Blob([bytes]);
  const expected = Buffer.from(bytes).toString('base64');
  assert.equal(await fileBase64(file), expected);
  assert.deepEqual(await nativeFileArgument(file, true), { base64: expected });
  const sent = await nativeFileArgument(file, false);
  assert.ok(sent instanceof Uint8Array);
  assert.deepEqual(Array.from(sent as Uint8Array), Array.from(bytes));
});

test('the Android app sends a native develop { base64 }, never a number array or bytes', async () => {
  const { invokeNativeDevelop } = await import('./rawDevelop');
  const bytes = new Uint8Array([0x4e, 0x49, 0x4b, 0x4f, 0x4e, 0, 1, 2, 255]);
  const sent: Array<{ command: string; argument: unknown }> = [];
  const invoke = async <T,>(command: string, argument: unknown) => { sent.push({ command, argument }); return new ArrayBuffer(16) as T; };
  for (const command of ['develop_raw_rgb16', 'develop_raw_rgb16_half'] as const) {
    await invokeNativeDevelop(command, new Blob([bytes]), { android: true, invoke });
  }
  assert.equal(sent.length, 2);
  for (const { argument } of sent) {
    assert.ok(!(argument instanceof Uint8Array) && !Array.isArray(argument));
    assert.deepEqual(argument, { base64: Buffer.from(bytes).toString('base64') });
    // What Tauri's postMessage path would put on the wire: one string, no number array.
    assert.equal(JSON.stringify(argument), JSON.stringify({ base64: 'TklLT04AAQL/' }));
  }
  sent.length = 0;
  await invokeNativeDevelop('develop_raw_rgb16', new Blob([bytes]), { android: false, invoke });
  assert.ok(sent[0].argument instanceof Uint8Array);
});

test('isAndroidShell follows the app shell and the user agent', async () => {
  const { isAndroidShell } = await import('./desktopShell');
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const set = (userAgent: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent }, configurable: true });
  try {
    assert.equal(isAndroidShell(), false); // no app shell (no window)
    (globalThis as Record<string, unknown>).window = { __TAURI_INTERNALS__: {} };
    set('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36');
    assert.equal(isAndroidShell(), true);
    set('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15');
    assert.equal(isAndroidShell(), false);
  } finally {
    delete (globalThis as Record<string, unknown>).window;
    if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
  }
});

test('Android: a file over the limit goes to WebAssembly without being read, encoded or sent', async () => {
  const { invokeNativeDevelop, ANDROID_NATIVE_FILE_LIMIT } = await import('./rawDevelop');
  let read = false;
  let invoked = false;
  const huge = { size: ANDROID_NATIVE_FILE_LIMIT + 1, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } } as unknown as Blob;
  const invoke = async <T,>() => { invoked = true; return new ArrayBuffer(0) as T; };
  await assert.rejects(invokeNativeDevelop('develop_raw_rgb16', huge, { android: true, invoke }), /too large/);
  assert.equal(read, false);
  assert.equal(invoked, false);
});
