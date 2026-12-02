import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

// A tab's storage for the page-side code (the NAS login), under node.
const memory = (): Storage => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, String(v)); }, removeItem: (k: string) => { map.delete(k); }, clear: () => map.clear(), key: () => null, get length() { return map.size; } } as Storage;
};
(globalThis as { localStorage?: Storage }).localStorage = memory();
(globalThis as { sessionStorage?: Storage }).sessionStorage = memory();

const { writeNew } = await import('./driveWriter.ts');
const { DropboxContentHash } = await import('../core/copyDestination.ts');
const { connectNas } = await import('./nasSource.ts');

const hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (size: number, seed = 1) => { const b = new Uint8Array(size); for (let i = 0; i < size; i += 1) b[i] = (i * 13 + seed) & 0xff; return b; };
const reader = (bytes: Uint8Array) => ({ size: bytes.length, slice: async (s: number, e: number) => bytes.slice(s, e) });
const concat = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const token = async () => 'test-token';
const body = async (init?: RequestInit) => new Uint8Array(await new Response(init?.body as BodyInit).arrayBuffer());

/** Dropbox, in memory: get_metadata, upload, upload sessions; refuses a clash as Dropbox does. */
function fakeDropbox() {
  const files = new Map<string, Uint8Array>();
  const sessions = new Map<string, Uint8Array[]>();
  const calls: string[] = [];
  const meta = (path: string) => ({ '.tag': 'file', path_display: path, content_hash: new DropboxContentHash().update(files.get(path)!).digest() });
  const fetch = async (url: string, init?: RequestInit) => {
    const endpoint = url.replace(/^https:\/\/(api|content)\.dropboxapi\.com\/2\//, '');
    calls.push(endpoint);
    const headers = init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer test-token');
    const arg = JSON.parse(headers['Dropbox-API-Arg'] ?? (init?.body as string) ?? '{}');
    if (endpoint === 'files/get_metadata') return files.has(arg.path) ? json(meta(arg.path)) : json({ error_summary: 'path/not_found/' }, 409);
    const data = await body(init);
    const commit = (path: string, bytes: Uint8Array) => {
      if (files.has(path)) return json({ error_summary: 'path/conflict/file/' }, 409);
      files.set(path, bytes);
      return json(meta(path));
    };
    if (endpoint === 'files/upload') { assert.equal(arg.mode, 'add'); assert.equal(arg.autorename, false); return commit(arg.path, data); }
    if (endpoint === 'files/upload_session/start') { const id = `s${sessions.size}`; sessions.set(id, [data]); return json({ session_id: id }); }
    if (endpoint === 'files/upload_session/append_v2') { sessions.get(arg.cursor.session_id)!.push(data); return json(null); }
    if (endpoint === 'files/upload_session/finish') { const parts = sessions.get(arg.cursor.session_id)!; parts.push(data); return commit(arg.commit.path, concat(parts)); }
    return json({ error_summary: 'unexpected' }, 400);
  };
  return { files, calls, fetch };
}

const dropbox = { kind: 'dropbox' as const, label: 'Dropbox', root: '/InFlight', template: '{projectName}' };

test('Dropbox: a new file is written with mode add, verified by its content hash, with progress to the end', async () => {
  const box = fakeDropbox();
  const bytes = bytesOf(100_000);
  const seen: number[] = [];
  const result = await writeNew(dropbox, 'Skomer/DSC_0001.NEF', reader(bytes), { sha256: hex(bytes), onProgress: (sent) => seen.push(sent) }, { fetch: box.fetch, token });
  assert.ok('verified' in result && result.verified);
  assert.equal(result.path, '/InFlight/Skomer/DSC_0001.NEF');
  assert.equal(result.hash.kind, 'dropbox');
  assert.deepEqual([...box.files.get('/InFlight/Skomer/DSC_0001.NEF')!], [...bytes]);
  assert.equal(seen.at(-1), bytes.length);
});

test('Dropbox: a large file goes in pieces through an upload session, never whole', async () => {
  const box = fakeDropbox();
  const bytes = bytesOf(8 * 1024 * 1024 * 2 + 5, 3);
  const result = await writeNew(dropbox, 'big.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch: box.fetch, token });
  assert.ok('verified' in result);
  assert.deepEqual(box.calls.filter((c) => c.includes('upload')), ['files/upload_session/start', 'files/upload_session/append_v2', 'files/upload_session/finish']);
});

test('Dropbox: something already there is never replaced, and its hash comes back so a re-run can say "same file"', async () => {
  const box = fakeDropbox();
  const bytes = bytesOf(5_000);
  box.files.set('/InFlight/a.NEF', bytes);
  const result = await writeNew(dropbox, 'a.NEF', reader(bytesOf(10)), { sha256: hex(bytesOf(10)) }, { fetch: box.fetch, token });
  assert.deepEqual(result, { refused: 'exists', path: '/InFlight/a.NEF', existing: { kind: 'dropbox', value: new DropboxContentHash().update(bytes).digest() } });
  assert.ok(!box.calls.some((c) => c.includes('upload')));
});

test('Stop between pieces ends the copy as stopped; a source that reads differently is never counted', async () => {
  const box = fakeDropbox();
  const stop = new AbortController();
  stop.abort();
  const bytes = bytesOf(10);
  assert.equal((await writeNew(dropbox, 'b.NEF', reader(bytes), { sha256: hex(bytes), signal: stop.signal }, { fetch: box.fetch, token }) as { refused: string }).refused, 'stopped');
  const changed = await writeNew(dropbox, 'c.NEF', reader(bytes), { sha256: hex(bytesOf(10, 9)) }, { fetch: box.fetch, token });
  assert.equal((changed as { refused: string }).refused, 'failed');
});

test('Google Drive: folders are found or made under InFlight\'s own folder, the upload is resumable, and sha256Checksum must match', async () => {
  const folders = new Map<string, string>([['root-id', 'InFlight']]);
  const files = new Map<string, { parent: string; name: string; bytes: Uint8Array }>();
  let upload: { name: string; parent: string; parts: Uint8Array[] } | null = null;
  const calls: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    calls.push(`${init?.method ?? 'GET'} ${u.pathname}`);
    if (u.pathname === '/drive/v3/files' && (init?.method ?? 'GET') === 'GET') {
      const q = u.searchParams.get('q')!;
      const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)![1].replace(/\\'/g, "'");
      const parent = /'([^']+)' in parents/.exec(q)![1];
      if (q.includes('folder')) return json({ files: [...folders].filter(([, n]) => n === `${parent}/${name}`).map(([id]) => ({ id })) });
      return json({ files: [...files].filter(([, f]) => f.parent === parent && f.name === name).map(([id, f]) => ({ id, sha256Checksum: hex(f.bytes) })) });
    }
    if (u.pathname === '/drive/v3/files' && init?.method === 'POST') { const meta = JSON.parse(init.body as string); const id = `f${folders.size}`; folders.set(id, `${meta.parents[0]}/${meta.name}`); return json({ id }); }
    if (u.pathname === '/upload/drive/v3/files' && init?.method === 'POST') {
      const meta = JSON.parse(init.body as string);
      upload = { name: meta.name, parent: meta.parents[0], parts: [] };
      return new Response(null, { status: 200, headers: { Location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=abc' } });
    }
    if (u.searchParams.get('upload_id') === 'abc' && init?.method === 'PUT') {
      upload!.parts.push(await body(init));
      const range = /bytes \d+-(\d+)\/(\d+)/.exec((init.headers as Record<string, string>)['Content-Range'])!;
      if (Number(range[1]) + 1 < Number(range[2])) return new Response(null, { status: 308 });
      const bytes = concat(upload!.parts);
      files.set('file-1', { parent: upload!.parent, name: upload!.name, bytes });
      return json({ id: 'file-1', sha256Checksum: hex(bytes) });
    }
    return json({}, 400);
  };
  const dest = { kind: 'googledrive' as const, label: 'Google Drive', root: 'root-id', template: '' };
  const bytes = bytesOf(9 * 1024 * 1024, 5);
  const result = await writeNew(dest, 'Shoots/Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch, token });
  assert.ok('verified' in result && result.hash.value === hex(bytes));
  assert.equal(calls.filter((c) => c === 'POST /drive/v3/files').length, 2);
  assert.ok(calls.filter((c) => c.startsWith('PUT')).length >= 2);
  // The same name again: refused with the stored file's checksum.
  const again = await writeNew(dest, 'Shoots/Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch, token });
  assert.deepEqual(again, { refused: 'exists', path: '/Google Drive/Shoots/Skomer/a.NEF', existing: { kind: 'sha256', value: hex(bytes) }, same: true });
});

test('OneDrive: an upload session that fails on a clash; a personal OneDrive (no SHA-256) is read back and checked', async () => {
  const stored = new Map<string, Uint8Array>();
  let parts: Uint8Array[] = [];
  let target = '';
  const fetch = async (url: string, init?: RequestInit) => {
    if (url.startsWith('https://upload.example/')) {
      assert.equal((init?.headers as Record<string, string>).Authorization, undefined, 'the token is never sent to the upload address');
      parts.push(await body(init));
      const range = /bytes \d+-(\d+)\/(\d+)/.exec((init?.headers as Record<string, string>)['Content-Range'])!;
      if (Number(range[1]) + 1 < Number(range[2])) return json({ nextExpectedRanges: [] }, 202);
      stored.set(target, concat(parts));
      return json({ id: 'x', file: { hashes: { quickXorHash: 'abc=' } } }, 201);
    }
    const path = decodeURIComponent(url.replace('https://graph.microsoft.com/v1.0/me/drive/root:', '').replace(/:(\/(createUploadSession|content))?(\?.*)?$/, ''));
    if (url.includes('createUploadSession')) {
      assert.equal(JSON.parse(init?.body as string).item['@microsoft.graph.conflictBehavior'], 'fail');
      target = path; parts = [];
      return json({ uploadUrl: 'https://upload.example/session' });
    }
    if (url.endsWith(':/content')) return stored.has(path) ? new Response(stored.get(path)! as BodyInit) : json({}, 404);
    return stored.has(path) ? json({ id: 'x', file: { hashes: { sha256Hash: hex(stored.get(path)!).toUpperCase() } } }) : json({ error: { code: 'itemNotFound' } }, 404);
  };
  const dest = { kind: 'onedrive' as const, label: 'OneDrive', root: '/Pictures/InFlight', template: '' };
  const bytes = bytesOf(9 * 1024 * 1024, 7);
  const result = await writeNew(dest, 'Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch, token });
  assert.ok('verified' in result, JSON.stringify(result));
  assert.deepEqual([...stored.get('/Pictures/InFlight/Skomer/a.NEF')!.subarray(0, 4)], [...bytes.subarray(0, 4)]);
  const again = await writeNew(dest, 'Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch, token });
  assert.deepEqual(again, { refused: 'exists', path: '/Pictures/InFlight/Skomer/a.NEF', existing: { kind: 'sha256', value: hex(bytes) }, same: true });
});

test('NAS over WebDAV: folders made, PUT with If-None-Match: *, read back and checked; a clash is refused', async () => {
  const files = new Map<string, Uint8Array>();
  const methods: string[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const path = decodeURIComponent(new URL(url).pathname);
    const method = init?.method ?? 'GET';
    methods.push(method);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (method === 'PROPFIND' && (path === '/dav' || path === '/dav/')) return new Response('<d:multistatus xmlns:d="DAV:"></d:multistatus>', { status: 207 });
    if (method === 'MKCOL') return new Response(null, { status: 201 });
    if (method === 'PROPFIND') return files.has(path) ? new Response('<d:multistatus xmlns:d="DAV:"></d:multistatus>', { status: 207 }) : new Response(null, { status: 404 });
    if (method === 'PUT') { assert.equal(headers['If-None-Match'], '*'); if (files.has(path)) return new Response(null, { status: 412 }); files.set(path, await body(init)); return new Response(null, { status: 201 }); }
    if (method === 'GET') return files.has(path) ? new Response(files.get(path)! as BodyInit) : new Response(null, { status: 404 });
    return new Response(null, { status: 405 });
  };
  assert.deepEqual(await connectNas({ url: 'https://nas.example.test/dav', username: 'me' }, 'pw', fetch), []);
  const dest = { kind: 'nas' as const, via: 'webdav' as const, label: 'Studio NAS', root: '/Copies', template: '' };
  const bytes = bytesOf(70_000, 11);
  const result = await writeNew(dest, 'Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch });
  assert.ok('verified' in result, JSON.stringify(result));
  assert.deepEqual([...files.get('/dav/Copies/Skomer/a.NEF')!], [...bytes]);
  assert.ok(!methods.includes('DELETE') && !methods.includes('MOVE'));
  const again = await writeNew(dest, 'Skomer/a.NEF', reader(bytes), { sha256: hex(bytes) }, { fetch });
  assert.deepEqual(again, { refused: 'exists', path: '/Copies/Skomer/a.NEF', existing: null });
});

test('a file on this device goes to the app\'s own upload: path, names and a fresh token only, progress for this job, Stop reaches the app', async () => {
  const calls: { command: string; args: Record<string, unknown> | undefined }[] = [];
  let handler: ((event: { payload: { jobId: string; sent: number; total: number } }) => void) | null = null;
  let unlistened = false;
  const stop = new AbortController();
  const native = {
    desktop: true,
    listen: async <T,>(event: string, h: (event: { payload: T }) => void) => { assert.equal(event, 'drive-upload-progress'); handler = h as never; return () => { unlistened = true; }; },
    invoke: async <T,>(command: string, args?: Record<string, unknown>) => {
      calls.push({ command, args });
      if (command === 'drive_upload_stop') return true as T;
      const jobId = (args!.request as { jobId: string }).jobId;
      handler!({ payload: { jobId: 'someone-else', sent: 1, total: 9 } });
      handler!({ payload: { jobId, sent: 4, total: 9 } });
      stop.abort();
      return { path: '/Backups/Skomer/b.nef', verified: true, hash: { kind: 'dropbox', value: 'f'.repeat(64) } } as T;
    },
  };
  const progress: [number, number][] = [];
  const result = await writeNew({ kind: 'dropbox', label: 'Dropbox', root: '/Backups', template: '' }, '../Skomer/./b.nef', { path: '/Volumes/CARD/DCIM/a.nef', size: 9 },
    { sha256: 'A'.repeat(64), onProgress: (s, t) => progress.push([s, t]), signal: stop.signal }, { token, native });
  assert.equal('verified' in result && result.verified, true);
  assert.deepEqual(progress, [[4, 9]]);
  const request = calls[0].args!.request as Record<string, unknown>;
  assert.equal(calls[0].command, 'drive_upload');
  assert.deepEqual({ ...request, jobId: 'x' }, { path: '/Volumes/CARD/DCIM/a.nef', kind: 'dropbox', root: '/Backups', folders: ['Skomer'], name: 'b.nef', sha256: 'a'.repeat(64), accessToken: 'test-token', jobId: 'x' });
  assert.deepEqual(calls[1], { command: 'drive_upload_stop', args: { jobId: request.jobId } });
  assert.equal(unlistened, true);
});

test('a file by its place on this device: refused in a browser, for a NAS, when stopped first, and said as sign-in when no token', async () => {
  const never = { desktop: true, listen: async () => () => undefined, invoke: async () => { throw new Error('must not be called'); } };
  const file = { path: '/Volumes/CARD/a.nef', size: 3 };
  const web = await writeNew({ kind: 'onedrive', label: 'OneDrive', root: '', template: '' }, 'a.nef', file, { sha256: '0'.repeat(64) }, { token, native: { ...never, desktop: false } });
  assert.equal('refused' in web && web.refused, 'failed');
  const nas = await writeNew({ kind: 'nas', label: 'NAS', root: '/photos', template: '', via: 'webdav' }, 'a.nef', file, { sha256: '0'.repeat(64) }, { token, native: never });
  assert.equal('refused' in nas && nas.refused, 'failed');
  const stopped = new AbortController(); stopped.abort();
  const early = await writeNew({ kind: 'googledrive', label: 'Drive', root: 'root', template: '' }, 'a.nef', file, { sha256: '0'.repeat(64), signal: stopped.signal }, { token, native: never });
  assert.equal('refused' in early && early.refused, 'stopped');
  const { SourceError } = await import('./photoSourceShared.ts');
  const signedOut = await writeNew({ kind: 'dropbox', label: 'Dropbox', root: '', template: '' }, 'a.nef', file, { sha256: '0'.repeat(64) }, { token: async () => { throw new SourceError('signIn'); }, native: never });
  assert.equal('refused' in signedOut && signedOut.refused, 'signIn');
});
