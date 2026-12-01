import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accessForEmailHash, accessFromGoogleCapabilities, accessFromGoogleRole, accessFromGraphRoles, acceptsLiveChange, applyChoice, buildManifest,
  changesComment, changesPath, compareStamps, driveAccessCan, emailHashFor, explainDriveRefusal, googleInviteRequest, graphInviteRequest,
  inviteChoices, inviteMessage, mergeChoices, nextStamp, observeStamp, parseChanges, parseChangesComment, parseClientMessage, parseManifest,
  parseRelayMessage, peopleFromGoogle, peopleFromGraph, photoView, presenceLabel, previewPath, previewSize, roomSecretFrom, serialiseChanges,
  type ChoiceState, type Stamp,
} from './driveCollab';

const KEY_A = 'a'.repeat(64);
const KEY_B = 'b'.repeat(64);
const ROOM = roomSecretFrom(new Uint8Array(32).fill(7));
const NOW = 1_764_600_000_000;
const st = (t: number, c = 0, n = 'deviceAAA'): Stamp => ({ t, c, n });

test('drive roles map to what people may do here, and nothing more', () => {
  assert.equal(accessFromGoogleRole('writer'), 'edit');
  assert.equal(accessFromGoogleRole('commenter'), 'pick');
  assert.equal(accessFromGoogleRole('reader'), 'view');
  assert.equal(accessFromGoogleRole('owner'), 'owner');
  assert.equal(accessFromGoogleRole('organizer'), 'owner');
  assert.equal(accessFromGoogleRole('fileOrganizer'), 'edit');
  assert.equal(accessFromGoogleRole('superuser'), null);
  assert.equal(accessFromGraphRoles(['read']), 'view');
  assert.equal(accessFromGraphRoles(['read', 'write']), 'edit');
  assert.equal(accessFromGraphRoles(['owner']), 'owner');
  assert.equal(accessFromGraphRoles('write'), null);
  assert.equal(driveAccessCan('pick', 'pick'), true);
  assert.equal(driveAccessCan('pick', 'comment'), true);
  assert.equal(driveAccessCan('pick', 'edit'), false);
  assert.equal(driveAccessCan('view', 'pick'), false);
  assert.equal(driveAccessCan(null, 'view'), false);
  assert.equal(driveAccessCan('edit', 'invite'), true);
});

test('own access comes from Google capabilities, which already count groups and domains', () => {
  assert.equal(accessFromGoogleCapabilities({ ownedByMe: true }), 'owner');
  assert.equal(accessFromGoogleCapabilities({ capabilities: { canAddChildren: true, canComment: true } }), 'edit');
  assert.equal(accessFromGoogleCapabilities({ capabilities: { canComment: true, canListChildren: true } }), 'pick');
  assert.equal(accessFromGoogleCapabilities({ capabilities: { canListChildren: true } }), 'view');
  assert.equal(accessFromGoogleCapabilities({ capabilities: {} }), null);
});

test('Google permissions.list becomes a people list; deleted entries are dropped', () => {
  const people = peopleFromGoogle([
    { id: 'p1', type: 'user', role: 'owner', emailAddress: 'Owner@Example.com', displayName: 'Ada Owner' },
    { id: 'p2', type: 'user', role: 'commenter', emailAddress: 'pat@example.com', displayName: 'Pat' },
    { id: 'p3', type: 'domain', role: 'reader', domain: 'example.com' },
    { id: 'p4', type: 'anyone', role: 'reader' },
    { id: 'p5', type: 'user', role: 'writer', emailAddress: 'gone@example.com', deleted: true },
    { id: 'p6', type: 'user', role: 'mystery', emailAddress: 'x@example.com' },
    null,
  ]);
  assert.deepEqual(people.map((p) => [p.permissionId, p.access, p.kind, p.name]), [
    ['p1', 'owner', 'person', 'Ada Owner'], ['p2', 'pick', 'person', 'Pat'], ['p3', 'view', 'organisation', 'example.com'], ['p4', 'view', 'anyone-with-link', 'Anyone with the link'],
  ]);
  assert.equal(people[0].email, 'owner@example.com');
  assert.equal(people[0].emailHash, emailHashFor('owner@example.com'));
  assert.equal(accessForEmailHash(people, emailHashFor(' PAT@example.com ')), 'pick');
  // A domain entry doesn't resolve to a person: unknown stays unknown.
  assert.equal(accessForEmailHash(people, emailHashFor('someone@example.com')), null);
});

test('Graph permissions become a people list; expired links and pending invites are handled', () => {
  const people = peopleFromGraph([
    { id: 'g1', roles: ['owner'], grantedToV2: { user: { displayName: 'Ada', email: 'ada@contoso.com' } } },
    { id: 'g2', roles: ['write'], grantedToV2: { siteUser: { displayName: 'Bo', loginName: 'bo@contoso.com' } } },
    { id: 'g3', roles: ['read'], invitation: { email: 'new@fabrikam.com' } },
    { id: 'g4', roles: ['read'], link: { scope: 'anonymous', type: 'view' } },
    { id: 'g5', roles: ['write'], link: { scope: 'users' }, grantedToIdentitiesV2: [{ user: { displayName: 'Cy', email: 'cy@contoso.com', id: 'u9' } }] },
    { id: 'g6', roles: ['write'], link: { scope: 'anonymous' }, expirationDateTime: new Date(NOW - 1).toISOString() },
  ], NOW);
  assert.deepEqual(people.map((p) => [p.permissionId, p.access, p.kind, p.pending]), [
    ['g1', 'owner', 'person', false], ['g2', 'edit', 'person', false], ['g3', 'view', 'person', true], ['g4', 'view', 'anyone-with-link', false], ['g5:u9', 'edit', 'person', false],
  ]);
  assert.equal(accessForEmailHash(people, emailHashFor('cy@contoso.com')), 'edit');
  // A pending invitation gives no access until it is accepted.
  assert.equal(accessForEmailHash(people, emailHashFor('new@fabrikam.com')), null);
});

test('invitations are Google and Microsoft requests that send their own email', () => {
  assert.deepEqual(inviteChoices('googledrive'), ['edit', 'pick', 'view']);
  assert.deepEqual(inviteChoices('onedrive'), ['edit', 'view']);
  const message = inviteMessage('Puffins, May', 'https://inflight.example/open?p=abc');
  assert.match(message, /Puffins, May/);
  assert.match(message, /photos stay on your computer/);
  const g = googleInviteRequest('1AbCdEfGhIjKlMn', 'Pat@Example.com', 'pick', message);
  const url = new URL(g.url);
  assert.equal(url.pathname, '/drive/v3/files/1AbCdEfGhIjKlMn/permissions');
  assert.equal(url.searchParams.get('sendNotificationEmail'), 'true');
  assert.equal(url.searchParams.get('emailMessage'), message);
  assert.deepEqual(g.body, { type: 'user', role: 'commenter', emailAddress: 'pat@example.com' });
  const m = graphInviteRequest('b!drive1', 'ITEM01', ['bo@contoso.com'], 'edit', message);
  assert.equal(m.url, 'https://graph.microsoft.com/v1.0/drives/b!drive1/items/ITEM01/invite');
  assert.deepEqual(m.body, { recipients: [{ email: 'bo@contoso.com' }], message, requireSignIn: true, sendInvitation: true, roles: ['write'] });
  assert.throws(() => graphInviteRequest('d', 'i', ['bo@contoso.com'], 'pick', message), /NOT_OFFERED/);
  assert.throws(() => googleInviteRequest('1AbCdEfGhIjKlMn', 'not an address', 'view', message), /INVALID_EMAIL/);
  assert.throws(() => googleInviteRequest('../etc', 'a@b.co', 'view', message), /INVALID_FOLDER/);
});

test('refusals are said in plain words and name whose rule it is', () => {
  const external = explainDriveRefusal('googledrive', 403, { error: { code: 403, message: 'Sharing outside your organisation is not allowed.', errors: [{ reason: 'shareOutNotPermitted' }] } });
  assert.match(external, /organisation's Google settings don't allow this share/);
  assert.match(external, /Google said: "Sharing outside your organisation is not allowed\."/);
  assert.match(explainDriveRefusal('onedrive', 403, { error: { code: 'accessDenied', message: 'Blocked by policy' } }), /Microsoft says you can't share/);
  assert.match(explainDriveRefusal('onedrive', 401, { error: { code: 'InvalidAuthenticationToken' } }), /Microsoft needs you to sign in again/);
  assert.match(explainDriveRefusal('googledrive', 429, {}), /limiting how many shares/);
  assert.match(explainDriveRefusal('onedrive', 404, null), /can't find the shared folder/);
  assert.match(explainDriveRefusal('onedrive', 500, 'oops'), /error 500/);
});

test('the manifest is checked field by field; previews and changes have fixed paths', () => {
  const manifest = buildManifest({ projectId: 'proj_1', name: 'Puffins', createdAtMs: NOW, createdBy: 'Ada', room: ROOM, locationKept: false,
    photos: [{ key: KEY_A, name: 'DSC_0001.NEF', width: 2048, height: 1365 }] });
  assert.equal(manifest.previewMaxEdge, 2048);
  assert.deepEqual(parseManifest(JSON.parse(JSON.stringify(manifest))), manifest);
  assert.equal(parseManifest({ ...manifest, room: 'short' }), null);
  assert.equal(parseManifest({ ...manifest, version: 2 }), null);
  const odd = parseManifest({ ...manifest, secret: 'x', photos: [...manifest.photos, { key: KEY_A, width: 1, height: 1 }, { key: '../x', width: 1, height: 1 }, { key: KEY_B, width: 4096, height: 10 }] });
  assert.equal(odd?.photos.length, 1);
  assert.equal('secret' in (odd as object), false);
  assert.throws(() => buildManifest({ ...manifest, photos: [{ key: 'nope', name: 'x', width: 1, height: 1 }] }), /INVALID_MANIFEST_PHOTOS/);
  assert.equal(previewPath(KEY_A), `previews/${KEY_A}.jpg`);
  assert.throws(() => previewPath('../../x'), /INVALID_PHOTO_KEY/);
  assert.equal(changesPath('ada-laptop-01'), 'changes/ada-laptop-01.json');
  assert.throws(() => changesPath('../x'), /INVALID_NODE/);
  assert.deepEqual(previewSize(6000, 4000), { width: 2048, height: 1365 });
  assert.deepEqual(previewSize(1200, 800), { width: 1200, height: 800 });
  assert.equal(ROOM.length, 43);
  assert.throws(() => roomSecretFrom(new Uint8Array(16)), /32_BYTES/);
});

test('clocks never go backwards and order changes the same way on every device', () => {
  const a = nextStamp(null, NOW, 'deviceAAA');
  const b = nextStamp(a, NOW, 'deviceAAA');
  assert.equal(b.c, 1);
  const c = nextStamp(b, NOW - 5_000, 'deviceAAA'); // clock went back
  assert.ok(compareStamps(c, b) > 0);
  const seen = st(NOW + 1_000, 3, 'deviceBBB');
  const after = nextStamp(observeStamp(c, seen, 'deviceAAA'), NOW, 'deviceAAA');
  assert.ok(compareStamps(after, seen) > 0);
  assert.equal(after.n, 'deviceAAA');
});

test('choices merge the same whatever order they arrive in', () => {
  const changes: [string, string, unknown, Stamp][] = [
    [KEY_A, 'stars', 3, st(NOW, 0, 'deviceAAA')],
    [KEY_A, 'stars', 5, st(NOW, 0, 'deviceBBB')], // same time: device id breaks the tie, the same way everywhere
    [KEY_A, 'recipe.exposure', 0.3, st(NOW + 1)],
    [KEY_A, 'recipe.exposure', 0.7, st(NOW + 2, 0, 'deviceBBB')],
    [KEY_A, 'pick', 'pick', st(NOW + 3)],
    [KEY_B, 'pick', 'reject', st(NOW + 4, 0, 'deviceBBB')],
    [KEY_A, 'pick', null, st(NOW + 5, 0, 'deviceBBB')],
  ];
  const fold = (list: typeof changes) => list.reduce((s, [p, f, v, t]) => applyChoice(s, p, f, v, t), {} as ChoiceState);
  const forwards = fold(changes);
  const backwards = fold([...changes].reverse());
  assert.deepEqual(forwards, backwards);
  const half1 = fold(changes.filter((_, i) => i % 2 === 0));
  const half2 = fold(changes.filter((_, i) => i % 2 === 1));
  assert.deepEqual(mergeChoices(half1, half2), forwards);
  assert.deepEqual(mergeChoices(half2, half1), forwards);
  assert.deepEqual(mergeChoices(forwards, forwards), forwards);
  assert.deepEqual(photoView(forwards, KEY_A), { stars: 5, pick: null, subject: null, recipe: { exposure: 0.7 } });
  assert.deepEqual(photoView(forwards, KEY_B).pick, 'reject');
  // Not allowed values and unknown fields change nothing.
  assert.equal(applyChoice(forwards, KEY_A, 'stars', 9, st(NOW + 9)), forwards);
  assert.equal(applyChoice(forwards, KEY_A, 'recipe.mask', 'data:image/png;base64,AAAA', st(NOW + 9)), forwards);
  assert.equal(applyChoice(forwards, KEY_A, 'owner', 'me', st(NOW + 9)), forwards);
  assert.equal(applyChoice(forwards, 'name.jpg', 'stars', 1, st(NOW + 9)), forwards);
});

test('a changes file keeps only what its writer was allowed to change', () => {
  let state: ChoiceState = {};
  state = applyChoice(state, KEY_A, 'pick', 'pick', st(NOW));
  state = applyChoice(state, KEY_A, 'comment', 'Lovely light', st(NOW));
  state = applyChoice(state, KEY_A, 'recipe.exposure', 0.5, st(NOW));
  const file = JSON.parse(JSON.stringify(serialiseChanges(state)));
  assert.deepEqual(parseChanges(file, 'edit', NOW), state);
  assert.deepEqual(Object.keys(parseChanges(file, 'pick', NOW)[KEY_A]).sort(), ['comment', 'pick']);
  assert.deepEqual(parseChanges(file, 'view', NOW), {});
  assert.deepEqual(parseChanges(file, null, NOW), {});
  // A stamp from a clock a day ahead would win every merge: refused.
  const ahead = serialiseChanges(applyChoice({}, KEY_A, 'stars', 4, st(NOW + 2 * 86_400_000)));
  assert.deepEqual(parseChanges(JSON.parse(JSON.stringify(ahead)), 'edit', NOW), {});
  assert.deepEqual(parseChanges({ format: 'other' }, 'edit', NOW), {});
  // Commenters keep theirs as a Drive comment.
  const pickOnly = applyChoice({}, KEY_B, 'pick', 'pick', st(NOW));
  assert.deepEqual(parseChangesComment(changesComment(pickOnly), 'pick', NOW), pickOnly);
  assert.deepEqual(parseChangesComment('just a normal comment', 'pick', NOW), {});
});

test('relay messages are checked field by field', () => {
  const join = parseClientMessage(JSON.stringify({ t: 'join', token: 'tok', room: ROOM, name: '  Ada  ', node: 'deviceAAA', extra: 1 }), NOW);
  assert.deepEqual(join, { t: 'join', token: 'tok', room: ROOM, name: 'Ada', node: 'deviceAAA' });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'cursor', photo: KEY_A, point: { x: 0.25, y: 1 } }), NOW), { t: 'cursor', photo: KEY_A, point: { x: 0.25, y: 1 } });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: 'cursor', photo: null, point: null }), NOW), { t: 'cursor', photo: null, point: null });
  assert.equal(parseClientMessage(JSON.stringify({ t: 'cursor', photo: KEY_A, point: { x: 2, y: 0 } }), NOW), null);
  assert.equal(parseClientMessage(JSON.stringify({ t: 'cursor', photo: 'IMG_1.jpg', point: null }), NOW), null);
  const change = { t: 'change', photo: KEY_A, field: 'recipe.exposure', value: 0.4, s: st(NOW) };
  assert.deepEqual(parseClientMessage(JSON.stringify(change), NOW), change);
  assert.equal(parseClientMessage(JSON.stringify({ ...change, field: 'pixels' }), NOW), null);
  assert.equal(parseClientMessage(JSON.stringify({ ...change, value: 'x'.repeat(61) }), NOW), null);
  assert.equal(parseClientMessage(JSON.stringify({ t: 'join', token: 'tok', room: 'guessable', name: 'A', node: 'deviceAAA' }), NOW), null);
  assert.equal(parseClientMessage('x'.repeat(9_000), NOW), null);
  assert.equal(parseClientMessage('not json', NOW), null);
  assert.equal(parseClientMessage('[]', NOW), null);
  const peer = { id: 'peer_123', name: 'Ada', emailHash: emailHashFor('ada@example.com'), node: 'deviceAAA' };
  assert.deepEqual(parseRelayMessage(JSON.stringify({ t: 'welcome', you: 'peer_999', peers: [peer, { id: 'bad' }] }), NOW), { t: 'welcome', you: 'peer_999', peers: [peer] });
  assert.deepEqual(parseRelayMessage(JSON.stringify({ ...change, from: 'peer_123' }), NOW), { ...change, from: 'peer_123' });
  assert.equal(parseRelayMessage(JSON.stringify(change), NOW), null); // no sender
  assert.deepEqual(parseRelayMessage(JSON.stringify({ t: 'error', code: 'ROOM_FULL', message: 'Full' }), NOW), { t: 'error', code: 'ROOM_FULL', message: 'Full' });
});

test('people in the room are named by the drive, and only the drive decides whose live changes apply', () => {
  const people = peopleFromGoogle([
    { id: 'p1', type: 'user', role: 'writer', emailAddress: 'ada@example.com', displayName: 'Ada Lovelace' },
    { id: 'p2', type: 'user', role: 'reader', emailAddress: 'vic@example.com', displayName: 'Vic' },
  ]);
  const ada = presenceLabel({ id: 'peer_1', name: 'Totally Ada', emailHash: emailHashFor('ada@example.com'), node: 'deviceAAA' }, people);
  assert.deepEqual(ada, { name: 'Ada Lovelace', onDrive: true, access: 'edit' });
  const stranger = presenceLabel({ id: 'peer_2', name: 'Mallory', emailHash: emailHashFor('m@evil.example'), node: 'deviceBBB' }, people);
  assert.deepEqual(stranger, { name: "Mallory (not on the drive's list)", onDrive: false, access: null });
  assert.equal(acceptsLiveChange('edit', 'recipe.exposure'), true);
  assert.equal(acceptsLiveChange('view', 'pick'), false);
  assert.equal(acceptsLiveChange('pick', 'pick'), true);
  assert.equal(acceptsLiveChange('pick', 'recipe.exposure'), false);
  assert.equal(acceptsLiveChange(null, 'stars'), false);
});

test('the same person on another device finds their own projects and is told plainly where the originals are', async () => {
  const { googleOwnProjectsQuery, graphOwnProjectsUrl, openHere, openHereWords } = await import('./driveCollab');
  const url = new URL(googleOwnProjectsQuery('tok'));
  assert.equal(url.searchParams.get('q'), "name = 'inflight-project.json' and trashed = false");
  assert.equal(url.searchParams.get('pageToken'), 'tok');
  assert.match(graphOwnProjectsUrl(), /\/me\/drive\/root:\/InFlight:\/children/);
  const photos = [{ key: KEY_A, name: 'a', width: 10, height: 10 }, { key: KEY_B, name: 'b', width: 10, height: 10 }];
  assert.deepEqual(openHere(photos, new Set([KEY_A, KEY_B])), { kind: 'originals' });
  assert.deepEqual(openHere(photos, new Set()), { kind: 'previews-only', missing: 2 });
  const some = openHere(photos, new Set([KEY_A]));
  assert.deepEqual(some, { kind: 'some-originals', here: 1, missing: 1 });
  assert.match(openHereWords(some), /1 photo found on this device\. 1 photo is on another device/);
  assert.match(openHereWords({ kind: 'previews-only', missing: 2 }), /export from the device that has the originals/);
});
