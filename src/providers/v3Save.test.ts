import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saveWithDialog } from './desktopShell';
import { saveOneFile, saveRoute, startSavingFiles, stoppingOnDecline, unnamedPlaceWords } from './v3Save';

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
function desktopApp(t: After, answers: { savePath?: string | null; folder?: string | null; existsSaysNo?: boolean; failWrite?: boolean }) {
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
        if (answers.failWrite) throw new Error('Disk full');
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
  assert.equal(app.commands.includes('plugin:fs|mkdir'), false, 'choosing a folder does not make any subfolders');
  await run.save(new Blob(['first']), 'DSC_0001.jpg');
  await run.save(new Blob(['second']), 'DSC_0002.jpg');
  await run.save(new Blob(['third']), 'DSC_0001.jpg');
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|open').length, 1, 'one folder question for the whole save');
  const written = [...app.files.keys()];
  assert.equal(written.length, 3);
  for (const path of written) assert.match(path, /^\/Volumes\/Card\/Out\/DSC_000[12](-2)?\.jpg$/);
  const byName = new Map(written.map((p) => [p.split('/').at(-1), text(app.files.get(p))]));
  assert.equal(byName.get('DSC_0001.jpg'), 'first');
  assert.equal(byName.get('DSC_0002.jpg'), 'second');
  assert.equal(byName.get('DSC_0001-2.jpg'), 'third', 'a repeated name gets a number, never replaces the first');
  assert.equal(run.where, '/Volumes/Card/Out', 'the receipt names the folder the person chose');
  assert.equal(app.commands.includes('plugin:fs|mkdir'), false);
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

test('a desktop save that never produces a file does not create a folder', async (t) => {
  const app = desktopApp(t, { folder: '/Volumes/Card/Out' });
  assert.ok(await startSavingFiles());
  assert.equal(app.commands.includes('plugin:fs|mkdir'), false);
  assert.equal(app.files.size, 0);
});

test('a desktop disk failure removes only the partial output and creates no folder', async (t) => {
  const app = desktopApp(t, { folder: '/Volumes/Card/Out', failWrite: true });
  const run = await startSavingFiles();
  assert.ok(run);
  app.files.set('/Volumes/Card/Out/keep.jpg', new TextEncoder().encode('keep'));
  await assert.rejects(run.save(new Blob(['partial']), 'DSC_0001.jpg'), /Disk full/);
  assert.deepEqual([...app.files.keys()], ['/Volumes/Card/Out/keep.jpg']);
  assert.equal(text(app.files.get('/Volumes/Card/Out/keep.jpg')), 'keep');
  assert.equal(app.commands.includes('plugin:fs|mkdir'), false);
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
  await run.save(new Blob(['second']), 'DSC_0002.jpg');
  assert.equal(text(app.files.get(`${folder}/DSC_0002-2.jpg`)), 'second', 'save under the next free filename');
  assert.equal(text(app.files.get(`${folder}/DSC_0002.jpg`)), 'not ours', 'the file that was there is unchanged');
  assert.equal(app.commands.includes('plugin:fs|remove'), false, 'and never removed');
  assert.equal(text(app.files.get(path)), 'first');
});

/**
 * The phone or tablet app (Tauri on iOS or Android): a fake bridge whose Save dialog hands back an opaque link to a new,
 * empty file the system made (a content:// link on Android, a security-scoped file URL on iOS), as the dialog plugin does.
 */
function phoneApp(t: After, answers: { links: (string | null)[]; userAgent?: string; existing?: Record<string, string> }) {
  const files = new Map<string, Uint8Array>(Object.entries(answers.existing ?? {}).map(([k, v]) => [k, new TextEncoder().encode(v)]));
  const commands: string[] = [];
  const asked: { defaultPath?: string }[] = [];
  const handles = new Map<number, string>();
  let nextHandle = 1;
  const links = [...answers.links];
  const invoke: Invoke = async (command, args) => {
    commands.push(command);
    const a = args as Record<string, unknown>;
    switch (command) {
      case 'plugin:dialog|save': {
        asked.push((a.options ?? {}) as { defaultPath?: string });
        const link = links.shift() ?? null;
        // The system makes the file empty when it is chosen, unless the provider handed back one already there.
        if (link && !files.has(link)) files.set(link, new Uint8Array());
        return link;
      }
      case 'plugin:fs|open': {
        const path = String(a.path);
        assert.notEqual((a.options as { createNew?: boolean }).createNew, true, 'a phone opens the file the system made');
        if (!files.has(path)) throw 'No such file';
        handles.set(nextHandle, path);
        return nextHandle++;
      }
      case 'plugin:fs|fstat': return { size: files.get(handles.get(a.rid as number)!)!.length, isFile: true, isDirectory: false, isSymlink: false, mtime: null, atime: null, birthtime: null, readonly: false };
      case 'plugin:fs|write': {
        const path = handles.get(a.rid as number)!;
        const data = new Uint8Array(a.data as Uint8Array);
        const before = files.get(path)!;
        const joined = new Uint8Array(before.length + data.length);
        joined.set(before); joined.set(data, before.length);
        files.set(path, joined);
        return data.byteLength;
      }
      case 'plugin:fs|close': case 'plugin:resources|close': return;
      default: throw new Error(`unexpected ${command}`);
    }
  };
  install(t, 'window', { __TAURI_INTERNALS__: { invoke, transformCallback: () => 0 } });
  install(t, 'document', { documentElement: {}, createElement: () => { throw new Error('No <a download> in the phone app: its web view has no download manager.'); } });
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: answers.userAgent ?? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15', maxTouchPoints: 5 } });
  t.after(() => {
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });
  return { files, commands, asked };
}

test('which saving each device uses, and what its receipt says when there is no folder to name', async (t) => {
  browserPage(t);
  assert.equal(saveRoute(), 'downloads');
  assert.equal(unnamedPlaceWords(), 'savedToDownloads');
  desktopApp(t, {});
  assert.equal(saveRoute(), 'folder');
  phoneApp(t, { links: [] });
  assert.equal(saveRoute(), 'each');
  assert.equal(unnamedPlaceWords(), 'savedWhereChosen', 'never "your browser\'s downloads" in the phone app: it has none');
});

test('in the phone app one file goes through the system Save dialog and is really written, not handed to a download link', async (t) => {
  const link = 'file:///private/var/mobile/Library/Mobile%20Documents/com~apple~CloudDocs/Pictures/video.mp4';
  const app = phoneApp(t, { links: [link] });
  assert.deepEqual(await saveOneFile(new Blob(['mp4 bytes']), 'video.mp4'), { saved: true, where: null });
  assert.equal(text(app.files.get(link)), 'mp4 bytes');
  assert.deepEqual(app.asked.map((o) => o.defaultPath), ['video.mp4'], 'only the name: no desktop Pictures folder is looked up');
  assert.equal(app.commands.some((c) => c.startsWith('plugin:path|') || c.startsWith('plugin:opener|')), false, 'no folder, no Finder');
});

test('in the phone app a cancelled Save dialog writes nothing and says so', async (t) => {
  const app = phoneApp(t, { links: [null] });
  assert.deepEqual(await saveOneFile(new Blob(['x']), 'kestrel-styles.json'), { saved: false });
  assert.equal(app.files.size, 0);
});

test('in the phone app several files ask once each, and a cancel stops asking and stops the job', async (t) => {
  const first = 'content://com.android.externalstorage.documents/document/primary%3APictures%2FDSC_0001.jpg';
  const app = phoneApp(t, { links: [first, null, 'content://never-asked'], userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36' });
  const run = await startSavingFiles();
  assert.ok(run);
  assert.equal(run.where, null, 'no folder name comes back from the system dialog');
  let stops = 0;
  const saving = stoppingOnDecline(run, () => { stops += 1; });
  await saving.save(new Blob(['first']), 'DSC_0001.jpg');
  assert.equal(text(app.files.get(first)), 'first');
  await assert.rejects(saving.save(new Blob(['second']), 'DSC_0002.jpg'), /msgExportCancelled/);
  assert.equal(stops, 1, 'the job is told to stop making files nobody will place');
  await assert.rejects(saving.save(new Blob(['third']), 'DSC_0003.jpg'), /msgExportCancelled/);
  assert.equal(app.commands.filter((c) => c === 'plugin:dialog|save').length, 2, 'no dialog after the cancel');
  assert.equal(saving.declined?.(), true);
});

test('in the phone app a link whose text carries no file name is accepted (Android Downloads ids), and a full file is never written over', async (t) => {
  const downloads = 'content://com.android.providers.downloads.documents/document/msf%3A31';
  const taken = 'content://com.android.externalstorage.documents/document/primary%3ADCIM%2FDSC_0001.NEF';
  const app = phoneApp(t, { links: [downloads, taken], existing: { [taken]: 'the original' }, userAgent: 'Mozilla/5.0 (Linux; Android 15) Mobile' });
  assert.equal(await saveWithDialog(new Blob(['xmp']), 'shoot.xmp', true), true, 'the name was chosen in the dialog; the link need not show it');
  assert.equal(text(app.files.get(downloads)), 'xmp');
  await assert.rejects(saveWithDialog(new Blob(['export']), 'DSC_0001.jpg'), /already contains data/);
  assert.equal(text(app.files.get(taken)), 'the original', 'an original handed back by a provider is never truncated');
});
