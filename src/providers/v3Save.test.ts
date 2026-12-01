import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveOneFile, startSavingFiles } from './v3Save';

type Invoke = (command: string, args: unknown, options?: unknown) => Promise<unknown>;
type After = { after(fn: () => void): void };

function install(t: After, key: 'window' | 'document', value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

/** A browser page: records each `<a download>` click, and refuses any desktop call. */
function browserPage(t: After) {
  const clicks: { href: string; download: string; rel: string; inPage: boolean }[] = [];
  const page = new Set<unknown>();
  install(t, 'window', {});
  install(t, 'document', {
    body: { appendChild: (node: unknown) => { page.add(node); } },
    createElement: (tag: string) => {
      assert.equal(tag, 'a');
      const link = {
        href: '', download: '', rel: '', style: { display: '' },
        click() { clicks.push({ href: link.href, download: link.download, rel: link.rel, inPage: page.has(link) }); },
        remove() { page.delete(link); },
      };
      return link;
    },
  });
  return { clicks, page };
}

/** The desktop app: a fake Tauri bridge with a file system in memory. */
function desktopApp(t: After, answers: { savePath?: string | null; folder?: string | null; existsSaysNo?: boolean }) {
  const files = new Map<string, Uint8Array>();
  const commands: string[] = [];
  const handles = new Map<number, string>();
  let nextHandle = 1;
  const invoke: Invoke = async (command, args, options) => {
    commands.push(command);
    const a = args as Record<string, unknown>;
    switch (command) {
      case 'plugin:fs|write_file': {
        // The one-call write: the bytes as the body, the path and createNew in the headers.
        const headers = (options as { headers: Record<string, string> }).headers;
        const path = decodeURIComponent(headers.path);
        assert.equal(JSON.parse(headers.options).createNew, true, 'never overwrite');
        if (files.has(path)) throw 'File exists (os error 17)';
        files.set(path, new Uint8Array(args as Uint8Array));
        return;
      }
      case 'plugin:fs|exists': return answers.existsSaysNo ? false : files.has(String(a.path));
      case 'plugin:fs|remove': files.delete(String(a.path)); return;
      case 'plugin:dialog|save': return answers.savePath ?? null;
      case 'plugin:dialog|open': return answers.folder ?? null;
      case 'plugin:path|join': return (a.paths as string[]).join('/');
      case 'plugin:path|resolve_directory': return '/Users/test/Pictures';
      case 'plugin:fs|mkdir': return;
      case 'plugin:fs|open': {
        const path = String(a.path);
        assert.equal((a.options as { createNew?: boolean }).createNew, true, 'never overwrite');
        if (files.has(path)) throw 'File exists';
        files.set(path, new Uint8Array());
        handles.set(nextHandle, path);
        return nextHandle++;
      }
      case 'plugin:fs|write': {
        const path = handles.get(a.rid as number)!;
        const data = new Uint8Array(a.data as Uint8Array);
        const before = files.get(path)!;
        const joined = new Uint8Array(before.length + data.length);
        joined.set(before); joined.set(data, before.length);
        files.set(path, joined);
        return data.byteLength;
      }
      case 'plugin:fs|close': case 'plugin:resources|close': case 'plugin:opener|reveal_item_in_dir': return;
      default: throw new Error(`unexpected ${command}`);
    }
  };
  install(t, 'window', { __TAURI_INTERNALS__: { invoke, transformCallback: () => 0 } });
  // The app's text module sets <html lang>; nothing else of the page is touched.
  install(t, 'document', { documentElement: {}, createElement: () => { throw new Error('No <a download> in the desktop app.'); } });
  return { files, commands };
}

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

test('in the browser one file is still an <a download>, with the same name, and it reports saved', async (t) => {
  const { clicks, page } = browserPage(t);
  assert.deepEqual(await saveOneFile(new Blob(['pdf']), 'inflight-photobook-a4.pdf'), { saved: true, where: null });
  assert.equal(clicks.length, 1);
  assert.equal(clicks[0].download, 'inflight-photobook-a4.pdf');
  assert.equal(clicks[0].rel, 'noopener');
  assert.ok(clicks[0].href.startsWith('blob:'));
  assert.equal(clicks[0].inPage, true, 'clicked while in the page');
  assert.equal(page.size, 0, 'the link is taken out again');
});

test('in the browser several files are several downloads, with no folder question', async (t) => {
  const { clicks } = browserPage(t);
  const run = await startSavingFiles();
  assert.ok(run);
  await run.save(new Blob(['a']), 'one.jpg');
  await run.save(new Blob(['b']), 'two.jpg');
  assert.deepEqual(clicks.map((c) => c.download), ['one.jpg', 'two.jpg']);
  assert.equal(run.where, null, 'a browser download has no folder the page can know');
});

test('in the desktop app one file goes through the system Save dialog, never replacing a file', async (t) => {
  const app = desktopApp(t, { savePath: '/Users/test/Pictures/InFlight Exports/video.mp4' });
  assert.deepEqual(await saveOneFile(new Blob(['mp4 bytes']), 'video.mp4'), { saved: true, where: '/Users/test/Pictures/InFlight Exports/video.mp4' }, 'says the very file it wrote');
  assert.ok(app.commands.includes('plugin:dialog|save'));
  assert.equal(text(app.files.get('/Users/test/Pictures/InFlight Exports/video.mp4')), 'mp4 bytes');
});

test('in the desktop app a cancelled Save dialog writes nothing and says so', async (t) => {
  const app = desktopApp(t, { savePath: null });
  assert.deepEqual(await saveOneFile(new Blob(['x']), 'judge.inflight-judge'), { saved: false });
  assert.equal(app.files.size, 0);
});

test('in the desktop app several files ask for a folder once and are written there without overwriting', async (t) => {
  const app = desktopApp(t, { folder: '/Volumes/Card/Out' });
  const run = await startSavingFiles();
  assert.ok(run);
  await run.save(new Blob(['first']), 'DSC_0001.jpg');
  await run.save(new Blob(['second']), 'DSC_0002.jpg');
  await run.save(new Blob(['third']), 'DSC_0001.jpg');
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1, 'one folder question for the whole save');
  const written = [...app.files.keys()];
  assert.equal(written.length, 3);
  for (const path of written) assert.match(path, /^\/Volumes\/Card\/Out\/InFlight Exports\/[^/]+\/DSC_000[12](-2)?\.jpg$/);
  const byName = new Map(written.map((p) => [p.split('/').at(-1), text(app.files.get(p))]));
  assert.equal(byName.get('DSC_0001.jpg'), 'first');
  assert.equal(byName.get('DSC_0002.jpg'), 'second');
  assert.equal(byName.get('DSC_0001-2.jpg'), 'third', 'a repeated name gets a number, never replaces the first');
  assert.match(run.where ?? '', /^\/Volumes\/Card\/Out\/InFlight Exports\/[^/]+$/, 'the run says the folder it wrote, for the receipt');
});

test('in the desktop app two long names cut to the same 150 characters are numbered, never looped on', async (t) => {
  const app = desktopApp(t, { folder: '/Out' });
  const run = await startSavingFiles();
  assert.ok(run);
  const base = 'a'.repeat(150);
  await run.save(new Blob(['one']), `${base}-one.jpg`);
  await run.save(new Blob(['two']), `${base}-two.jpg`);
  await run.save(new Blob(['three']), `${base}-thr.JPG`);
  const names = [...app.files.keys()].map((p) => p.split('/').at(-1)!);
  assert.equal(names.length, 3);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 3, 'three different files');
  for (const name of names) assert.ok(name.length <= 150, `${name.length} characters`);
  assert.match(names[1], /-2\.jpg$/, 'the number is kept when the name is cut');
  assert.match(names[2], /-3\.JPG$/i);
});

test('in the desktop app a cancelled folder question starts no save', async (t) => {
  const app = desktopApp(t, { folder: null });
  assert.equal(await startSavingFiles(), null);
  assert.equal(app.files.size, 0);
});

test('in the desktop app an export never overwrites or removes a file already there, even one that appears after the check', async (t) => {
  // The exists check says no (the file appeared between the check and the write): createNew refuses it at the write.
  const app = desktopApp(t, { folder: '/Volumes/Card/Out', existsSaysNo: true });
  const run = await startSavingFiles();
  assert.ok(run);
  await run.save(new Blob(['first']), 'DSC_0001.jpg');
  const [path] = [...app.files.keys()];
  const folder = path.slice(0, path.lastIndexOf('/'));
  // Someone else's file at the very path the next save will use.
  app.files.set(`${folder}/DSC_0002.jpg`, new TextEncoder().encode('not ours'));
  await assert.rejects(run.save(new Blob(['second']), 'DSC_0002.jpg'), /exists/);
  assert.equal(text(app.files.get(`${folder}/DSC_0002.jpg`)), 'not ours', 'the file that was there is unchanged');
  assert.equal(app.commands.includes('plugin:fs|remove'), false, 'and never removed');
  assert.equal(text(app.files.get(path)), 'first');
});
