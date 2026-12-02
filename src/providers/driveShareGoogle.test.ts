import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DriveShareError, drivePeople, folderName, inviteToDrive, shareToDrive, type DriveDeps } from './driveShareGoogle';
import { applyChoice, parseManifest, parseChanges } from '../core/driveCollab';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const NOW = 1_764_600_000_000;

interface Call { method: string; url: string; meta?: Record<string, unknown>; body?: string; auth: string | null }

/** A stand-in for Google Drive: records each call and answers like Drive v3. */
function fakeDrive(fail: (call: Call) => Response | null = () => null) {
  const calls: Call[] = [];
  let n = 0;
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const call: Call = { method: init.method ?? 'GET', url, auth: (init.headers as Record<string, string>)?.Authorization ?? null };
    if (init.body instanceof FormData) {
      call.meta = JSON.parse(await (init.body.get('metadata') as Blob).text());
      call.body = await (init.body.get('file') as Blob).text();
    } else if (typeof init.body === 'string') call.body = init.body;
    calls.push(call);
    const refused = fail(call);
    if (refused) return refused;
    if (url.includes('/permissions') && call.method === 'GET') {
      return Response.json({ permissions: [
        { id: 'p1', type: 'user', role: 'owner', emailAddress: 'ada@example.com', displayName: 'Ada' },
        { id: 'p2', type: 'user', role: 'commenter', emailAddress: 'pat@example.com', displayName: 'Pat' },
      ] });
    }
    return Response.json({ id: `id${++n}` });
  };
  const deps: DriveDeps = { token: async () => 'tok', fetchImpl, random: (k) => new Uint8Array(k).fill(9) };
  return { calls, deps };
}

const photos = (bad: string | null = null) => [KEY_A, KEY_B].map((key, i) => ({
  key, name: `DSC_000${i}.NEF`,
  preview: async () => (key === bad ? null : { jpeg: new Blob([`jpeg-${i}`], { type: 'image/jpeg' }), width: 2048, height: 1365 }),
}));
const project = { projectId: 'proj_1', name: 'Puffins / May', createdBy: 'Ada', node: 'ada-laptop-01', nowMs: NOW };

test('sharing makes the folder, the project file, first picks and one preview per photo, on the person\'s own Drive', async () => {
  const { calls, deps } = fakeDrive();
  const choices = applyChoice({}, KEY_A, 'pick', 'pick', { t: NOW, c: 0, n: 'ada-laptop-01' });
  const progress: number[] = [];
  const result = await shareToDrive(project, photos(), choices, (done) => progress.push(done), deps);
  assert.deepEqual(progress, [1, 2]);
  assert.equal(result.uploaded, 2);
  assert.deepEqual(result.failed, []);
  assert.ok(calls.every((c) => c.auth === 'Bearer tok' && c.url.startsWith('https://www.googleapis.com/')), 'only Google, only with the person\'s token');
  const folders = calls.filter((c) => c.body?.includes('application/vnd.google-apps.folder')).map((c) => JSON.parse(c.body!));
  assert.deepEqual(folders.map((f) => [f.name, f.parents ?? null]), [['InFlight – Puffins May', null], ['previews', ['id1']], ['changes', ['id1']]]);
  const uploads = calls.filter((c) => c.meta);
  assert.deepEqual(uploads.map((c) => [c.meta!.name, c.meta!.parents]), [
    ['ada-laptop-01.json', ['id3']], [`${KEY_A}.jpg`, ['id2']], [`${KEY_B}.jpg`, ['id2']], ['inflight-project.json', ['id1']],
  ]);
  const manifest = parseManifest(JSON.parse(uploads[3].body!));
  assert.equal(manifest?.name, 'Puffins / May');
  assert.equal(manifest?.locationKept, false);
  assert.deepEqual(manifest?.photos.map((p) => p.key), [KEY_A, KEY_B]);
  assert.equal(result.manifest.room, manifest?.room);
  assert.deepEqual(parseChanges(JSON.parse(uploads[0].body!), 'owner', NOW), choices);
  // Nothing but the file names InFlight chose: no originals, no photo names in paths.
  assert.ok(!calls.some((c) => c.url.includes('DSC_')));
});

test('a photo with no preview is reported and the rest still go; signed out stops the share', async () => {
  const { deps } = fakeDrive();
  const result = await shareToDrive(project, photos(KEY_A), {}, () => undefined, deps);
  assert.deepEqual(result.failed, [KEY_A]);
  assert.equal(result.uploaded, 1);
  assert.deepEqual(result.manifest.photos.map((p) => p.key), [KEY_B], 'the project file lists only photos whose preview arrived');

  const signedOut: DriveDeps = { ...deps, token: async () => { throw new Error('no'); } };
  await assert.rejects(shareToDrive(project, photos(), {}, () => undefined, signedOut), (e: unknown) => e instanceof DriveShareError && e.refusal.kind === 'signIn');
  const offline: DriveDeps = { ...deps, fetchImpl: async () => { throw new TypeError('network'); } };
  await assert.rejects(shareToDrive(project, photos(), {}, () => undefined, offline), (e: unknown) => e instanceof DriveShareError && e.refusal.kind === 'offline');
});

test('stopping part way leaves the rest reported, not silently dropped', async () => {
  const { deps } = fakeDrive();
  const stop = new AbortController();
  const result = await shareToDrive(project, photos(), {}, (done) => { if (done === 1) stop.abort(); }, deps, stop.signal);
  assert.equal(result.uploaded, 1);
  assert.deepEqual(result.failed, [KEY_B]);
});

test('the people list is Google\'s own, and Google sends the invitation', async () => {
  const { calls, deps } = fakeDrive();
  const people = await drivePeople('1AbCdEfGhIjKlMn', deps);
  assert.deepEqual(people.map((p) => [p.name, p.access]), [['Ada', 'owner'], ['Pat', 'pick']]);
  await inviteToDrive('1AbCdEfGhIjKlMn', 'Bo@Example.com', 'edit', 'Puffins', 'https://inflight.example/open', deps);
  const invite = calls.at(-1)!;
  assert.equal(new URL(invite.url).searchParams.get('sendNotificationEmail'), 'true');
  assert.deepEqual(JSON.parse(invite.body!), { type: 'user', role: 'writer', emailAddress: 'bo@example.com' });
  await assert.rejects(inviteToDrive('1AbCdEfGhIjKlMn', 'not an address', 'view', 'P', 'https://x', deps), (e: unknown) => e instanceof DriveShareError && e.refusal.kind === 'badEmail');
});

test('an organisation\'s rule is passed on as Google\'s, with their own words', async () => {
  const { deps } = fakeDrive((c) => (c.method === 'POST' && c.url.includes('/permissions')
    ? Response.json({ error: { code: 403, message: 'Sharing outside example.com is turned off.', errors: [{ reason: 'shareOutNotPermitted' }] } }, { status: 403 }) : null));
  await assert.rejects(inviteToDrive('1AbCdEfGhIjKlMn', 'x@other.org', 'view', 'P', 'https://x', deps),
    (e: unknown) => e instanceof DriveShareError && e.refusal.kind === 'organisation' && e.refusal.theirs === 'Sharing outside example.com is turned off.');
});

test('folder names are tidy and bounded', () => {
  assert.equal(folderName('  '), 'InFlight – Project');
  assert.equal(folderName('a/b\\c'), 'InFlight – a b c');
  assert.equal(folderName('x'.repeat(300)).length, 'InFlight – '.length + 120);
});

test('offered only when the server says so: hidden while the switch is off, signed out or offline; Pro to start', async () => {
  const { driveShareStanding } = await import('./driveShareGoogle');
  const transport = (body: unknown, status = 200, token: string | null = 't') => ({
    session: async () => token,
    request: async (_m: string, path: string) => { assert.equal(path, '/v1/me/drive-collab/status'); return { status, body }; },
  });
  assert.equal(await driveShareStanding(transport({ available: false, pro: true }), true), 'hidden');
  assert.equal(await driveShareStanding(transport({ available: true, pro: false }), true), 'notPro');
  assert.equal(await driveShareStanding(transport({ available: true, pro: true }), true), 'ready');
  assert.equal(await driveShareStanding(transport({ available: true, pro: true }, 200, null), true), 'hidden');
  assert.equal(await driveShareStanding(transport({ available: true, pro: true }, 500), true), 'hidden');
  assert.equal(await driveShareStanding(transport({ available: true, pro: true }), false), 'hidden');
});
