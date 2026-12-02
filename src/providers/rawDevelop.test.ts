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

test('native develop does not invoke a decode when the file read finishes after its deadline', async () => {
  const { invokeNativeDevelop } = await import('./rawDevelop');
  for (const android of [false, true]) {
    const controller = new AbortController();
    let finish!: (bytes: ArrayBuffer) => void;
    const reading = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
    let reads = 0;
    let invokes = 0;
    const file = { size: 16, arrayBuffer: () => { reads++; return reading; } } as unknown as Blob;
    const invoke = async <T,>() => { invokes++; return new ArrayBuffer(16) as T; };
    const started = invokeNativeDevelop('develop_raw_rgb16', file, { android, invoke, signal: controller.signal });
    assert.equal(reads, 1);
    const deadline = new Error('deadline expired');
    controller.abort(deadline);
    finish(new ArrayBuffer(16));
    await assert.rejects(started, (error: unknown) => error === deadline);
    assert.equal(invokes, 0);
    await assert.rejects(invokeNativeDevelop('develop_raw_rgb16_half', file, { android, invoke, signal: controller.signal }),
      (error: unknown) => error === deadline);
    assert.equal(reads, 1, 'already-expired requests do not start a read');
    assert.equal(invokes, 0);
  }
});

test('Android aborts the in-flight FileReader when native request preparation times out', async () => {
  const { invokeNativeDevelop } = await import('./rawDevelop');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  let readers = 0;
  let cancelled = 0;
  let invokes = 0;
  class TestReader {
    onabort: (() => void) | null = null;
    onloadend: (() => void) | null = null;
    readAsDataURL() { readers++; }
    abort() { cancelled++; this.onabort?.(); this.onloadend?.(); }
  }
  Object.defineProperty(globalThis, 'FileReader', { value: TestReader, configurable: true });
  try {
    const controller = new AbortController();
    const invoke = async <T,>() => { invokes++; return new ArrayBuffer(16) as T; };
    const request = invokeNativeDevelop('develop_raw_rgb16_half', new Blob([new Uint8Array(16)]),
      { android: true, invoke, signal: controller.signal });
    assert.equal(readers, 1);
    const deadline = new Error('deadline expired');
    controller.abort(deadline);
    await assert.rejects(request, (error: unknown) => error === deadline);
    assert.equal(cancelled, 1);
    assert.equal(invokes, 0);
  } finally {
    if (original) Object.defineProperty(globalThis, 'FileReader', original);
    else Reflect.deleteProperty(globalThis, 'FileReader');
  }
});

test('a linked RAW ticket received after the deadline is dropped without reading any piece', async () => {
  const { readHeldPicture } = await import('./rawDevelop');
  const controller = new AbortController();
  const deadline = new Error('deadline expired');
  controller.abort(deadline);
  let takes = 0;
  let drops = 0;
  await assert.rejects(readHeldPicture(7, 8, async () => {
    takes++;
    return new ArrayBuffer(8);
  }, async () => { drops++; }, controller.signal), (error: unknown) => error === deadline);
  assert.equal(takes, 0);
  assert.equal(drops, 1);
});

test('a failed or expired linked RAW transfer drains issued reads without asking for another piece', async () => {
  const { readHeldPicture, HELD_PIECE_BYTES } = await import('./rawDevelop');
  for (const expires of [false, true]) {
    const controller = new AbortController();
    const failure = new Error(expires ? 'deadline expired' : 'piece failed');
    const replies: Array<{ resolve: (value: ArrayBuffer) => void; reject: (error: Error) => void }> = [];
    let drops = 0;
    let settled = false;
    let pending = 0;
    let pendingAtDrop = -1;
    let takes = 0;
    const work = readHeldPicture(7, 4 * HELD_PIECE_BYTES, () => {
      takes++;
      if (replies.length >= 3) return Promise.reject(new Error('Unexpected extra read'));
      pending++;
      return new Promise<ArrayBuffer>((resolve, reject) => replies.push({ resolve, reject })).finally(() => { pending--; });
    }, async () => { drops++; pendingAtDrop = pending; }, controller.signal);
    const observed = assert.rejects(work, (error: unknown) => error === failure).finally(() => { settled = true; });
    assert.equal(replies.length, 3);
    if (expires) {
      controller.abort(failure);
      replies[0].resolve(new ArrayBuffer(HELD_PIECE_BYTES));
    } else {
      replies[0].reject(failure);
    }
    await new Promise((resolve) => setImmediate(resolve));
    const settledBeforeDrain = settled;
    replies[1].resolve(new ArrayBuffer(HELD_PIECE_BYTES));
    replies[2].resolve(new ArrayBuffer(HELD_PIECE_BYTES));
    await observed;
    assert.equal(settledBeforeDrain, false);
    assert.equal(drops, 1);
    assert.equal(takes, 3);
    assert.equal(pendingAtDrop, 0);
  }
});

test('the linked full and recovery commands never start decoding after a slow header read expires', async () => {
  const { developRawRgb16At, developRawRgb16RecoveryAt } = await import('./rawDevelop');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const commands: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { __TAURI_INTERNALS__: { invoke: async (command: string) => {
      commands.push(command);
      throw new Error('Unexpected native command');
    } } },
  });
  try {
    for (const recovery of [false, true]) {
      const controller = new AbortController();
      const deadline = new Error('deadline expired');
      let finish!: (value: ArrayBuffer) => void;
      const header = new Promise<ArrayBuffer>((resolve) => { finish = resolve; });
      let headerStarted!: () => void;
      const reading = new Promise<void>((resolve) => { headerStarted = resolve; });
      const ranges = { size: 16, slice: () => ({ arrayBuffer: () => { headerStarted(); return header; } }) } as unknown as Blob;
      const request = recovery
        ? developRawRgb16RecoveryAt('linked.nef', 16, ranges, -1, controller.signal)
        : developRawRgb16At('linked.nef', 16, ranges, controller.signal);
      const observed = assert.rejects(request, (error: unknown) => error === deadline);
      await reading;
      controller.abort(deadline);
      finish(new ArrayBuffer(8));
      await observed;
    }
    assert.deepEqual(commands, []);
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
